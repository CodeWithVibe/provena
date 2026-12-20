// Requests: "For me" lists, submitted tracking, the lifecycle progress bar and the request page.
// The form is generated from the metadata standard: each party edits only the fields it fills.
import { ReactNode, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, ApiError, Me, session } from "../api";
import { useI18n } from "../i18n";
import { Hover, useToast } from "../assistant/Common";
import { askConfirm } from "../shared/Shell";

export type Step = {
  step: string; state: "done" | "current" | "todo" | "recalled"; date?: string; actor?: string; dept?: string;
  planned?: string; waiting_days?: number; attempt?: number; returned?: boolean; reason?: string; reason_en?: string;
};
export type Brief = {
  request_id: string; request_type: string; workflow_stage: string; owner_dept: string; current_handler_dept: string | null;
  return_count: number; asset_id: string | null; title: string; version_number?: string; effective_date?: string;
  updated_at: string; returned: boolean; steps: Step[]; status: string; group: string; title_zh?: string | null;
};
export type Field = {
  code: string; type: string; enum?: string; filled_by: string; required: boolean; value: unknown;
  source: "request" | "inherited" | null; changed: boolean; label_en?: string | null; label_zh?: string | null;
};

/** Label of a field: extension fields carry their own labels; all others come from the data dictionary. */
export function useFieldLabel() {
  const { field, lang } = useI18n();
  return (f: { code: string; label_en?: string | null; label_zh?: string | null }) =>
    (lang === "zh" ? f.label_zh || f.label_en : f.label_en) || field(f.code);
}
export type Detail = Brief & {
  details: Record<string, unknown>; created_by: string; fields: Field[]; previous_version: string | null;
  previous_title_zh: string | null; editable: boolean; allowed_actions: string[]; open_corrections: number;
  files: { file_id: number; file_name: string; size_bytes: number }[];
};
export type Revision = { clause: string; change: string; summary: string };

const PARTY_OF_STAGE: Record<string, string> = {
  SUBMISSION: "VS", APPROVAL: "VS", BACKFILL: "VS", CATALOGUING: "KM", ACCEPTANCE: "KM", RELEASE: "KM", ASSESSMENT: "KM",
  ENABLEMENT: "KM", INGESTION: "TT", IMPLEMENTATION: "TT",
};
// Fields shown in the form for each party (the rest are system fields, shown only in the side panel)
const FORM_SKIP = new Set(["version_id", "asset_id", "language", "supersedes", "superseded_by", "lifecycle_status", "ext",
  "next_review_date", "last_review_date", "archive_date", "checksum_sha256", "ingestion_status", "index_status",
  "embedding_model", "chunk_count", "revision_table", "contains_personal_data"]);

// Value-stream fields asked for by request type (other parties see all of their fields)
export const VS_FIELDS: Record<string, string[]> = {
  NEW_ASSET: ["asset_type", "title_en", "title_zh", "region", "version_number", "effective_date"],
  NEW_VERSION: ["title_en", "title_zh", "region", "version_number", "change_type", "effective_date"],
  EXTENSION: [], CHANGE_REQUEST: ["effective_date"], WITHDRAWAL: ["withdrawal_date", "withdrawal_reason"],
  FIELD_CHANGE: ["fc_label_zh", "fc_label_en", "fc_reason"],
};

export function fmtValue(v: unknown, f: { enum?: string; type: string }, enumLabel: (e: string, c: string) => string,
  sep: string): string {
  if (v === null || v === undefined || v === "") return "";
  if (f.type === "json") return Array.isArray(v) ? (v as Revision[]).map((r) => `${r.clause} ${enumLabel("change_marker", r.change)}`).join(sep) : "";
  if (Array.isArray(v)) return v.map((x) => (f.enum ? enumLabel(f.enum, String(x)) : String(x))).join(sep);
  if (f.enum) return enumLabel(f.enum, String(v));
  if (Array.isArray(v) || typeof v === "object") return "";
  return String(v);
}

/** Whether a value-stream field applies to this request type (the revision table only to new versions). */
export function vsFieldApplies(code: string, type: string): boolean {
  return code === "revision_table" ? type === "NEW_VERSION" : (VS_FIELDS[type] || []).includes(code);
}

export function TypeTag({ type }: { type: string }) {
  const { enumLabel } = useI18n();
  return <span className="mtag info">{enumLabel("request_type", type)}</span>;
}

const STATUS_TONE: Record<string, string> = {
  DRAFT: "grey", RETURNED: "bad", PENDING_EFFECTIVE: "teal", EFFECTIVE: "ok", RECALLED: "dark", CORRECTION: "warn",
};
/** Status tag shared by lists, lifecycle management and the bell; it names the step shown in the progress bar. */
export function StatusTag({ status }: { status: string }) {
  const { enumLabel } = useI18n();
  return <span className={`stag ${STATUS_TONE[status] || "info"}`}>{enumLabel("request_status", status)}</span>;
}

/** Lifecycle progress bar: done green with date, current blue with days waiting, returned red, not started grey. */
export function Progress({ steps, mini }: { steps: Step[]; mini?: boolean }) {
  const { t, enumLabel, accountName, lang } = useI18n();
  const label = (s: string) => (s === "EFFECTIVE" ? t("progress.effective") : enumLabel("workflow_stage", s));
  return (
    <ol className={`progress ${mini ? "mini" : ""}`}>
      {steps.map((s, i) => {
        const cls = s.state === "current" && s.returned ? "returned" : s.state;
        const tip = s.state === "done"
          ? (s.actor === "SYSTEM" ? t("progress.done_by_system", { date: s.date || "" })
            : t("progress.done_by", { who: s.actor ? accountName(s.actor) : "", date: s.date || "" }))
          : s.state === "current" ? (s.returned ? t("progress.returned_reason", { reason: (lang === "en" && s.reason_en) || s.reason || "" })
            : s.waiting_days !== undefined ? t("progress.in_progress_waiting", { n: String(s.waiting_days) }) : t("progress.waiting_effective", { date: s.planned || "" }))
            : s.state === "recalled" ? t("progress.recalled") : t("progress.not_started");
        return (
          <li key={s.step + i} className={`pstep ${cls}`} data-tip={mini ? `${label(s.step)}${tip ? " · " + tip : ""}` : undefined}>
            <span className="pdot">{s.state === "done" ? <i className="ti ti-check" aria-hidden="true" /> : cls === "returned" ? "!" : ""}</span>
            {!mini && (
              <span className="plabel">
                <b>{label(s.step)}{s.attempt && s.attempt > 1 ? <span className="small"> {t("progress.attempt", { n: String(s.attempt) })}</span> : null}</b>
                <span className="small">
                  {s.state === "done" ? (
                    <><span className="pwho">{s.actor === "SYSTEM" ? t("system.actor") : s.actor ? accountName(s.actor) : ""}</span><span>{s.date}</span></>
                  ) : s.state === "current" ? (s.returned ? t("progress.returned") : s.waiting_days !== undefined ? t("progress.in_progress_waiting", { n: String(s.waiting_days) }) : t("progress.waiting_effective", { date: s.planned || "" }))
                    : s.state === "recalled" ? t("progress.recalled")
                      : <Hover card={<span>{s.planned ? t("progress.planned", { date: s.planned }) : t("progress.not_started")}</span>}><span>{t("progress.not_started")}</span></Hover>}
                </span>
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function IdRow({ r }: { r: Brief & { previous_version?: string | null; details?: Record<string, unknown> } }) {
  const { t, enumLabel, field } = useI18n();
  const asset = r.asset_id || (r.details?.asset_id as string) || "";
  const ver = r.version_number || (r.details?.version_number as string) || "";
  return (
    <div className="id-row small muted">
      <span>{r.request_id}</span>
      {asset && <span>{asset}</span>}
      {ver && <span>v{ver}{r.previous_version && r.request_type === "NEW_VERSION" ? ` (${t("request.replaces", { v: r.previous_version.split("@")[1] })})` : ""}</span>}
      <span>{field("owner_dept")}{t("punct.colon")}{enumLabel("department", r.owner_dept)}</span>
    </div>
  );
}

export function RequestRow({ r, onOpen, me, onChanged, showHandler }: {
  r: Brief; onOpen: () => void; me?: Me; onChanged?: () => void; showHandler?: boolean;
}) {
  const { t, lang, enumLabel } = useI18n();
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [withdraw, setWithdraw] = useState(false);
  const cur = r.steps.find((s) => s.state === "current");
  // the owning value stream may withdraw a draft, or recall a submitted request until it is released
  const canWithdraw = !!me && me.account.party === "VS" && r.owner_dept === me.account.department
    && (r.group === "TO_SUBMIT" || (r.group === "IN_PROGRESS" && r.workflow_stage !== "RELEASE" && r.request_type !== "FIELD_CHANGE")
      || (r.request_type === "FIELD_CHANGE" && ["ASSESSMENT", "APPROVAL"].includes(r.workflow_stage)));
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    document.addEventListener("click", close);
    return () => document.removeEventListener("click", close);
  }, [menu]);
  const openMenu = (e: React.MouseEvent) => {
    e.preventDefault(); e.stopPropagation();
    if (e.type === "contextmenu") { setMenu({ x: e.clientX, y: e.clientY }); return; }
    const b = (e.currentTarget as HTMLElement).getBoundingClientRect();     // the dots button: open below it, right-aligned
    setMenu({ x: b.right - 170, y: b.bottom + 4 });
  };
  return (
    <div className="req-row" onClick={onOpen} onContextMenu={openMenu}>
      <div className="req-main">
        <div className="req-title"><TypeTag type={r.request_type} />{(lang === "zh" && r.title_zh) || r.title}<StatusTag status={r.status} /></div>
        <IdRow r={r} />
      </div>
      <div className="req-side">
        <Progress steps={r.steps} mini />
        <span className="small muted">
          {showHandler && r.current_handler_dept ? <>{enumLabel("department", r.current_handler_dept)} · </> : null}
          {cur?.waiting_days !== undefined ? t("progress.waiting", { n: String(cur.waiting_days) })
            : r.group === "PENDING_EFFECTIVE" && r.effective_date ? t("progress.waiting_effective", { date: r.effective_date })
              : enumLabel("lifecycle_group", r.group)}
        </span>
      </div>
      <button className="icon-btn row-more" data-tip={t("request.more")} aria-label={t("request.more")} onClick={openMenu}>
        <i className="ti ti-dots" aria-hidden="true" />
      </button>
      {menu && (
        <div className="menu-pop ctx" style={{ left: menu.x, top: menu.y }} onClick={(e) => e.stopPropagation()}>
          <button className="mi" onClick={() => { setMenu(null); onOpen(); }}><i className="ti ti-external-link" aria-hidden="true" />{t("button.open")}</button>
          {canWithdraw && <button className="mi danger" onClick={() => { setMenu(null); setWithdraw(true); }}>
            <i className="ti ti-arrow-back-up" aria-hidden="true" />{t("request.withdraw")}</button>}
        </div>
      )}
      {withdraw && <WithdrawDialog r={r} onClose={() => setWithdraw(false)} onDone={() => { setWithdraw(false); onChanged?.(); }} />}
    </div>
  );
}

function WithdrawDialog({ r, onClose, onDone }: { r: Brief; onClose: () => void; onDone: () => void }) {
  const { t } = useI18n();
  const [reason, setReason] = useState("");
  const [err, setErr] = useState("");
  return (
    <div className="modal-back" onClick={(e) => { e.stopPropagation(); onClose(); }}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>{t("request.withdraw_title", { id: r.request_id })}</h3>
        <p className="small muted">{t("request.withdraw_hint")}</p>
        <textarea className="input" rows={3} autoFocus placeholder={t("request.recall_reason")} value={reason} onChange={(e) => setReason(e.target.value)} />
        {err && <p className="error small">{err}</p>}
        <div className="row-end">
          <button className="chip" onClick={onClose}>{t("button.cancel")}</button>
          <button className="chip danger" disabled={!reason.trim()} onClick={() => api(`/api/platform/requests/${r.request_id}/actions`,
            { method: "POST", body: JSON.stringify({ action: "RECALL", reason }) }).then(onDone).catch((e: ApiError) => setErr(t(e.code)))}>{t("request.withdraw")}</button>
        </div>
      </div>
    </div>
  );
}

// Indicator cards of each "For me" page: one per status waiting on me; each card filters the list
const PAGE_CARDS: Record<string, string[]> = {
  to_submit: ["DRAFT", "RETURNED", "BACKFILL"], to_approve: ["APPROVAL"], to_catalogue: ["CATALOGUING", "ASSESSMENT", "RETURNED"],
  to_accept: ["ACCEPTANCE", "RELEASE", "ENABLEMENT", "RETURNED"], to_ingest: ["INGESTION", "IMPLEMENTATION", "RETURNED"],
};
const ALWAYS = new Set(["DRAFT", "RETURNED", "APPROVAL", "CATALOGUING", "ACCEPTANCE", "RELEASE", "INGESTION"]);

/** One "For me" page: only items waiting on me. Indicator cards filter the list; new requests start here. */
export function RequestList({ me, stages, canCreate }: { me: Me; stages: string[]; canCreate?: boolean }) {
  const { t, enumLabel } = useI18n();
  const navigate = useNavigate();
  const [todo, setTodo] = useState<Brief[] | null>(null);
  const [filter, setFilter] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const load = () => api<Brief[]>("/api/platform/requests?box=todo").then((x) => setTodo(x.filter((r) => stages.includes(r.workflow_stage)))).catch(() => setTodo([]));
  useEffect(() => { load(); }, [stages.join(",")]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (!todo) return <div className="page" />;
  const menuKey = canCreate ? "to_submit" : stagesMenu(stages);
  const cards = PAGE_CARDS[menuKey].map((k) => [k, todo.filter((r) => r.status === k).length] as [string, number])
    .filter(([k, n]) => n > 0 || ALWAYS.has(k));
  const list = filter ? todo.filter((r) => r.status === filter) : todo;
  return (
    <div className="page">
      <div className="page-head"><h2>{t(`menu.${menuKey}`)}</h2></div>
      <div className="kpi-row">
        {cards.map(([k, n]) => (
          <button key={k} className={`kpi link ${n ? (k === "RETURNED" ? "bad" : k === "DRAFT" ? "grey-k" : "info") : "zero"} ${filter === k ? "selected" : ""}`}
            data-tip={t("request.card_filter_tip")} onClick={() => setFilter(filter === k ? null : k)}>
            <span className="small muted">{enumLabel("request_status", k)}</span><b>{n}</b>
          </button>
        ))}
      </div>
      <div className="list-head">
        <b>{filter ? enumLabel("request_status", filter) : t("request.filter_all")}</b><span className="muted">{list.length}</span>
        {filter && <button className="link-btn small" onClick={() => setFilter(null)}>{t("request.show_all")}</button>}
        <span className="grow" />
        {canCreate && <button className="chip primary" onClick={() => setCreating(true)}><i className="ti ti-plus" aria-hidden="true" />{t("request.new")}</button>}
      </div>
      {list.length === 0 ? <p className="muted">{t("request.none")}</p>
        : list.map((r) => <RequestRow key={r.request_id} r={r} me={me} onChanged={load} onOpen={() => navigate(`/platform/request?id=${r.request_id}`)} />)}
      {creating && <NewRequest onClose={() => setCreating(false)} onCreated={(id) => navigate(`/platform/request?id=${id}`)} />}
    </div>
  );
}

function stagesMenu(stages: string[]) {
  if (stages.includes("APPROVAL")) return "to_approve";
  if (stages.includes("CATALOGUING")) return "to_catalogue";
  if (stages.includes("ACCEPTANCE")) return "to_accept";
  return "to_ingest";
}

export function NewRequest({ onClose, onCreated, initialType = "NEW_VERSION", initialAsset = "" }: {
  onClose: () => void; onCreated: (id: string) => void; initialType?: string; initialAsset?: string;
}) {
  const { t, lang, enumLabel, field } = useI18n();
  const [type, setType] = useState(initialType);
  const [asset, setAsset] = useState(initialAsset);
  const [title, setTitle] = useState("");
  const [assets, setAssets] = useState<{ asset_id: string; title_en: string; title_zh: string | null; owner_dept: string; lifecycle_status: string }[]>([]);
  const [err, setErr] = useState("");
  useEffect(() => {
    api<{ items: typeof assets }>("/api/platform/assets").then((x) => {
      const mine = new Map<string, (typeof assets)[number]>();
      x.items.filter((a) => a.asset_id.startsWith("INT-") && a.owner_dept === "RC_FCC").forEach((a) => mine.set(a.asset_id, a));
      setAssets([...mine.values()]);
    }).catch(() => undefined);
  }, []);
  const needsAsset = type !== "NEW_ASSET" && type !== "FIELD_CHANGE";
  const create = () => api<{ request_id: string }>("/api/platform/requests", {
    method: "POST", body: JSON.stringify({ request_type: type, asset_id: needsAsset ? asset : null, title: needsAsset ? null : title, lang }),
  }).then((r) => onCreated(r.request_id)).catch((e: ApiError) => setErr(t(e.code)));
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>{t("request.new")}</h3>
        <label className="small muted">{t("request.type")}</label>
        <div className="seg">
          {["NEW_ASSET", "NEW_VERSION", "EXTENSION", "WITHDRAWAL", "CHANGE_REQUEST", "FIELD_CHANGE"].map((x) => (
            <button key={x} className={type === x ? "on" : ""} onClick={() => setType(x)}>{enumLabel("request_type", x)}</button>
          ))}
        </div>
        {needsAsset ? (
          <>
            <label className="small muted">{t("request.asset")}</label>
            <select className="input" value={asset} onChange={(e) => setAsset(e.target.value)}>
              <option value="">{t("request.choose_asset")}</option>
              {assets.map((a) => <option key={a.asset_id} value={a.asset_id}>{a.asset_id} · {(lang === "zh" && a.title_zh) || a.title_en}</option>)}
            </select>
          </>
        ) : (
          <>
            <label className="small muted">{type === "FIELD_CHANGE" ? field(lang === "en" ? "fc_label_en" : "fc_label_zh") : t("request.title_en")}</label>
            <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
            {type !== "FIELD_CHANGE" && <p className="small muted">{t("request.asset_id_hint")}</p>}
          </>
        )}
        {err && <p className="error small">{err}</p>}
        <div className="row-end">
          <button className="chip" onClick={onClose}>{t("button.cancel")}</button>
          <button className="chip primary" disabled={needsAsset ? !asset : !title.trim()} onClick={create}>{t("request.create")}</button>
        </div>
      </div>
    </div>
  );
}

function FieldInput({ f, value, onChange }: { f: Field; value: unknown; onChange: (v: unknown) => void }) {
  const { enumLabel, enumValues, t } = useI18n();
  if (f.type === "enum_multi" && f.enum) return <MultiSelect enumName={f.enum} value={Array.isArray(value) ? (value as string[]) : []} onChange={onChange} />;
  if (f.type === "enum" && f.enum) {
    return (
      <select className="input" value={(value as string) || ""} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">{t("field.choose")}</option>
        {enumValues(f.enum).map((v) => <option key={v} value={v}>{enumLabel(f.enum!, v)}</option>)}
      </select>
    );
  }
  if (f.type === "string_list") {
    return <input className="input" value={Array.isArray(value) ? (value as string[]).join(", ") : ""}
      onChange={(e) => onChange(e.target.value.split(",").map((x) => x.trim()).filter(Boolean))} />;
  }
  return <input className="input" type={f.type === "date" ? "date" : f.type === "integer" ? "number" : "text"}
    value={value === null || value === undefined ? "" : String(value)}
    onChange={(e) => onChange(f.type === "integer" ? (e.target.value ? Number(e.target.value) : null) : e.target.value || null)} />;
}

/** Multi-value picker that scales with the enum: chosen values as tags; clicking opens a searchable checklist where
 *  each value is ticked or unticked. "ALL" (all regions) excludes the individual values. */
export function MultiSelect({ enumName, value, onChange }: { enumName: string; value: string[]; onChange: (v: string[]) => void }) {
  const { t, enumLabel, enumValues } = useI18n();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  useEffect(() => {
    if (!open) return;
    const close = () => { setOpen(false); setQ(""); };
    document.addEventListener("click", close);
    return () => document.removeEventListener("click", close);
  }, [open]);
  const toggle = (v: string) => onChange(value.includes(v) ? value.filter((x) => x !== v)
    : v === "ALL" ? ["ALL"] : [...value.filter((x) => x !== "ALL"), v]);
  const all = enumValues(enumName).filter((v) => !q || enumLabel(enumName, v).toLowerCase().includes(q.toLowerCase()) || v.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className={`multi input ${open ? "open" : ""}`} onClick={(e) => { e.stopPropagation(); setOpen(true); }}>
      {value.length === 0 && !open && <span className="muted small">{t("field.multi_none")}</span>}
      {value.map((v) => <span key={v} className="multi-tag">{enumLabel(enumName, v)}</span>)}
      {open ? <input className="multi-q" autoFocus placeholder={t("field.multi_search")} value={q} onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && all[0]) { e.preventDefault(); toggle(all[0]); } if (e.key === "Escape") setOpen(false); }} />
        : <span className="multi-add small"><i className="ti ti-chevron-down" aria-hidden="true" />{t("field.multi_edit")}</span>}
      {open && all.length > 0 && (
        <div className="multi-list">
          {all.map((v) => (
            <button key={v} className={`mi ${value.includes(v) ? "on" : ""}`} onClick={(e) => { e.stopPropagation(); toggle(v); }}>
              <i className={`ti ti-${value.includes(v) ? "square-check" : "square"}`} aria-hidden="true" />{enumLabel(enumName, v)}
            </button>))}
        </div>)}
    </div>
  );
}

function RevisionTable({ rows, editable, onChange }: { rows: Revision[]; editable: boolean; onChange: (r: Revision[]) => void }) {
  const { t, enumLabel } = useI18n();
  const set = (i: number, k: keyof Revision, v: string) => onChange(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  return (
    <div className="rev-table">
      <table>
        <thead><tr><th className="rev-change">{t("revision.change")}</th><th className="rev-clause">{t("revision.clause")}</th><th>{t("revision.summary")}</th>{editable && <th />}</tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              <td>{editable ? (
                <select className="input" value={r.change} onChange={(e) => set(i, "change", e.target.value)}>
                  {["NEW", "MODIFIED", "DELETED", "EDITORIAL"].map((c) => <option key={c} value={c}>{enumLabel("change_marker", c)}</option>)}
                </select>) : <span className={`mtag change-${r.change.toLowerCase()}`}>{enumLabel("change_marker", r.change)}</span>}</td>
              <td>{editable ? <input className="input" value={r.clause} onChange={(e) => set(i, "clause", e.target.value)} /> : r.clause}</td>
              <td>{editable ? <input className="input" value={r.summary} onChange={(e) => set(i, "summary", e.target.value)} /> : r.summary}</td>
              {editable && <td><button className="icon-btn" data-tip={t("button.delete")} onClick={() => onChange(rows.filter((_, j) => j !== i))}><i className="ti ti-trash" aria-hidden="true" /></button></td>}
            </tr>
          ))}
        </tbody>
      </table>
      {editable && <button className="link-btn small" onClick={() => onChange([...rows, { clause: "", change: "MODIFIED", summary: "" }])}><i className="ti ti-plus" aria-hidden="true" />{t("revision.add_row")}</button>}
    </div>
  );
}

const ACTION_TONE: Record<string, string> = { RETURN: "bad", RECALL: "ghost" };
// Knowledge management and tech team forms: fields grouped by purpose, in the order they are decided
const SECTIONS: [string, string[]][] = [
  ["classify", ["normative_status", "business_domain", "subject_tags"]],
  ["source", ["source_type", "issuing_body", "source_reference", "retrieval_date"]],
  ["licence", ["licence_type", "ai_use_permitted", "redistribution_permitted", "licence_review_status", "classification"]],
  ["lifecycle", ["expiry_date", "review_cycle", "retention_period"]],
  ["file", ["file_format", "page_count", "machine_readability", "extraction_quality"]],
];
// What knowledge management confirms before accepting an ingested version
const ACCEPT_CHECKS = ["fields", "source", "revision", "test"];

/** The request page: progress, identity, own-party form, file, revision table, actions. */
export function RequestPage({ me, id, onLoaded, focusField, setFocusField, openPanel }: {
  me: Me; id: string; onLoaded: (d: Detail | null) => void; focusField: string | null; setFocusField: (c: string | null) => void;
  openPanel: (tab: string) => void;
}) {
  const { t, enumLabel, lang } = useI18n();
  const label = useFieldLabel();
  const navigate = useNavigate();
  const [d, setD] = useState<Detail | null>(null);
  const [newField, setNewField] = useState(false);
  const [draft, setDraft] = useState<Record<string, unknown>>({});
  const [reasonFor, setReasonFor] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [err, setErr] = useState("");
  const [missing, setMissing] = useState<string[]>([]);
  const [checks, setChecks] = useState<string[]>([]);
  const [toast, showToast] = useToast();
  const party = me.account.party || "";
  const load = () => api<Detail>(`/api/platform/requests/${id}`).then((x) => { setD(x); setDraft({}); onLoaded(x); }).catch(() => onLoaded(null));
  useEffect(() => { load(); }, [id]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {        // the side panel asks for a reload after a correction is fixed
    const h = () => load();
    window.addEventListener("provena:reload-request", h);
    return () => window.removeEventListener("provena:reload-request", h);
  }, [id]);   // eslint-disable-line react-hooks/exhaustive-deps
  // the side panel shows the same data live
  useEffect(() => { if (d) onLoaded({ ...d, fields: d.fields.map((f) => (f.code in draft ? { ...f, value: draft[f.code], source: "request", changed: true } : f)) }); },
    [draft]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!d) return <div className="page" />;
  const mine = d.fields.filter((f) => f.filled_by === party && !FORM_SKIP.has(f.code)
    && (party !== "VS" || (VS_FIELDS[d.request_type] || []).includes(f.code)));
  const val = (f: Field) => (f.code in draft ? draft[f.code] : f.value);
  const filled = mine.filter((f) => { const v = val(f); return !(v === null || v === undefined || v === "" || (Array.isArray(v) && !v.length)); }).length;
  const dirty = Object.keys(draft).length > 0;
  const rev = ((draft.revision_table ?? d.details.revision_table) as Revision[] | undefined) || [];
  const showRev = d.request_type === "NEW_VERSION" || rev.length > 0;
  const canEditRev = d.editable && party === "VS";
  const empty = (v: unknown) => v === null || v === undefined || v === "" || (Array.isArray(v) && !v.length);
  const clear = (code: string) => missing.includes(code) && setMissing(missing.filter((c) => c !== code));
  // value-stream form: basic information together; revision type sits with the revision table
  const ORDER = ["asset_type", "title_en", "title_zh", "version_number", "effective_date", "region"];
  const revFields = mine.filter((f) => f.code === "change_type");
  const basic = mine.filter((f) => f.code !== "change_type")
    .sort((x, y) => (ORDER.indexOf(x.code) + 1 || 99) - (ORDER.indexOf(y.code) + 1 || 99));
  const row = (f: Field) => (
    <div key={f.code} className={`form-row ${f.type === "enum_multi" ? "wide" : ""} ${focusField === f.code ? "focus" : ""} ${missing.includes(f.code) ? "invalid" : ""}`}
      onFocus={() => setFocusField(f.code)}>
      <label>{label(f)}{f.required && <span className="req">*</span>}
        {f.source === "inherited" && !(f.code in draft) && <span className="mtag muted-tag">{t("field.inherited")}</span>}
      </label>
      <FieldInput f={f} value={val(f)} onChange={(v) => { setDraft({ ...draft, [f.code]: v }); clear(f.code); }} />
    </div>
  );
  // a draft never submitted can be cancelled next to Save draft; later the owner withdraws it with a reason
  const canCancel = party === "VS" && d.status === "DRAFT" && d.allowed_actions.includes("RECALL");
  const save = () => api(`/api/platform/requests/${id}`, { method: "PATCH", body: JSON.stringify({ details: draft }) })
    .then(() => { showToast(t("request.saved")); load(); }).catch((e: ApiError) => setErr(t(e.code)));
  const act = (action: string, why?: string) => {
    if (!["RETURN", "RECALL"].includes(action)) {
      const gap = mine.filter((f) => f.required && empty(val(f))).map((f) => f.code);
      if (d.request_type === "NEW_VERSION" && party === "VS" && !rev.length) gap.push("revision_table");
      setMissing(gap);
      if (gap.length) return;
    }
    const run = () => api(`/api/platform/requests/${id}/actions`, { method: "POST", body: JSON.stringify({ action, reason: why || null }) })
      .then(() => { showToast(t("request.done", { action: enumLabel("workflow_action", action) })); setReasonFor(null); setReason(""); if (action === "RECALL" && canCancel) navigate(-1); else load(); })
      .catch((e: ApiError) => setErr(t(e.code)));
    const go = () => {
      if (dirty) api(`/api/platform/requests/${id}`, { method: "PATCH", body: JSON.stringify({ details: draft }) }).then(run).catch((e: ApiError) => setErr(t(e.code)));
      else run();
    };
    if (!["RETURN", "RECALL"].includes(action) && d.open_corrections > 0)
      askConfirm(t("correction.open_warning", { n: String(d.open_corrections) }), t("button.continue"), t("button.cancel")).then((yes) => yes && go());
    else go();
  };
  const upload = (file: File) => {
    fetch(`/api/platform/requests/${id}/files?name=${encodeURIComponent(file.name)}`, {
      method: "POST", body: file, headers: { Authorization: `Bearer ${session.get()}` },
    }).then((r) => { if (!r.ok) throw new Error(); load(); }).catch(() => setErr(t("error.upload_failed")));
  };
  const cur = d.steps.find((s) => s.state === "current");
  const accepting = party === "KM" && d.workflow_stage === "ACCEPTANCE" && d.allowed_actions.includes("ACCEPT");
  const handlerParty = PARTY_OF_STAGE[d.workflow_stage];
  return (
    <div className="page request-page">
      <button className="link-btn small" onClick={() => navigate(-1)}><i className="ti ti-arrow-left" aria-hidden="true" />{t("button.back")}</button>
      <Progress steps={d.steps} />
      {cur?.returned && (
        <div className="notice bad"><i className="ti ti-arrow-back-up" aria-hidden="true" />
          {t("request.returned_notice", { reason: (lang === "en" && cur.reason_en) || cur.reason || "" })}</div>
      )}
      <div className="req-title big"><TypeTag type={d.request_type} />{(lang === "zh" && (d.details.title_zh as string)) || d.title}</div>
      <IdRow r={d} />
      <div className="panel-links small">
        {([["metadata", "layout-sidebar-right"], ["source_text", "file-text"], ["discussion", "messages"]] as [string, string][]).map(([k, icon]) => (
          <button key={k} className="link-btn small" data-tip={t(`panel.open_${k}_tip`)} onClick={() => openPanel(k)}><i className={`ti ti-${icon}`} aria-hidden="true" />{t(`panel.${k}`)}</button>))}
      </div>
      {!d.editable && d.workflow_stage !== "COMPLETED" && d.workflow_stage !== "RECALLED" && (
        <p className="muted small">{t("request.waiting_for", { party: enumLabel("party", handlerParty || "SYS"), stage: enumLabel("workflow_stage", d.workflow_stage) })}</p>
      )}

      {!d.editable && d.allowed_actions.some((a) => a !== "RECALL") && (
        <button className="notice-line link" data-tip={t("request.review_hint_tip")} onClick={() => openPanel("metadata")}>
          <i className="ti ti-layout-sidebar-right" aria-hidden="true" />{t("request.review_hint")}</button>
      )}
      {d.editable && d.request_type === "EXTENSION" && party === "VS" && (
        <p className="notice-line"><i className="ti ti-info-circle" aria-hidden="true" />{t("request.extension_hint")}</p>
      )}
      {d.editable && basic.length > 0 && party === "VS" && (
        <section className="form-sec">
          <div className="sec-head"><h3>{t("request.sec_basic")}</h3>
            <span className="small muted">{t("request.my_fields_count", { n: String(filled), m: String(mine.length) })}</span></div>
          <div className="form-grid">{basic.map(row)}</div>
        </section>
      )}
      {d.editable && basic.length > 0 && party !== "VS" && <>
        <div className="sec-summary small muted">{t("request.my_fields_count", { n: String(filled), m: String(mine.length) })}</div>
        {[...SECTIONS, ["other", basic.map((f) => f.code).filter((c) => !SECTIONS.some(([, cs]) => cs.includes(c)))] as [string, string[]]].map(([k, codes]) => {
          const fs = basic.filter((f) => codes.includes(f.code));
          if (!fs.length) return null;
          const bad = fs.filter((f) => missing.includes(f.code)).length;
          return (
            <section key={k} className={`form-sec ${bad ? "has-missing" : ""}`}>
              <div className="sec-head"><h3>{t(k === "other" ? "request.my_fields" : `request.sec_${k}`)}</h3>
                <span className="small muted">{fs.filter((f) => !empty(val(f))).length} / {fs.length}</span>
                {bad > 0 && <span className="small bad-text">{t("request.sec_missing", { n: String(bad) })}</span>}</div>
              <div className="form-grid">{fs.map(row)}</div>
            </section>);
        })}
      </>}

      {(showRev || (d.editable && revFields.length > 0)) && (
        <section className={`form-sec ${missing.includes("revision_table") ? "invalid" : ""}`}>
          <div className="sec-head"><h3>{t("request.sec_revision")}</h3></div>
          {d.editable && revFields.length > 0 && <div className="form-grid">{revFields.map(row)}</div>}
          {showRev && <>
            <div className="sub-head"><b>{label({ code: "revision_table" })}</b>{d.request_type === "NEW_VERSION" && <span className="req">*</span>}
              {canEditRev && <span className="small muted">{t("revision.hint")}</span>}</div>
            <RevisionTable rows={rev} editable={canEditRev} onChange={(r) => { setDraft({ ...draft, revision_table: r }); clear("revision_table"); }} />
          </>}
        </section>
      )}

      {d.editable && party === "VS" && d.request_type !== "FIELD_CHANGE" && (
        <button className="ext-add field-add" onClick={() => setNewField(true)}>
          <i className="ti ti-plus" aria-hidden="true" /><b>{t("field.request_new")}</b><span className="muted">{t("request.field_change_hint")}</span>
        </button>)}
      {party === "VS" && (d.editable || d.files.length > 0) && (
        <section className="form-sec">
          <div className="sec-head"><h3>{t("request.file")}</h3></div>
          {d.files.map((f) => (
            <div key={f.file_id} className="file-row"><i className="ti ti-file-type-pdf" aria-hidden="true" />{f.file_name}
              <span className="small muted">{Math.max(1, Math.round(f.size_bytes / 1024))} KB</span>
              {d.editable && <>
                <label className="link-btn small">{t("file.replace")}<input type="file" hidden onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} /></label>
                <button className="link-btn small bad" onClick={() => api(`/api/platform/requests/${id}/files/${f.file_id}`, { method: "DELETE" }).then(load)}>{t("button.delete")}</button>
              </>}
            </div>
          ))}
          {d.editable && d.files.length === 0 && (
            <label className="chip"><i className="ti ti-upload" aria-hidden="true" />{t("file.upload")}<input type="file" hidden onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} /></label>
          )}
        </section>
      )}

      {d.request_type === "FIELD_CHANGE" && ["BACKFILL", "ENABLEMENT", "COMPLETED"].includes(d.workflow_stage) && <BackfillTable id={id} />}
      {newField && <NewRequest initialType="FIELD_CHANGE" onClose={() => setNewField(false)} onCreated={(nid) => { setNewField(false); navigate(`/platform/request?id=${nid}`); }} />}

      {accepting && (
        <section className="form-sec accept-sec">
          <div className="sec-head"><h3>{t("accept.title")}</h3><span className="small muted">{checks.length} / {ACCEPT_CHECKS.length}</span></div>
          {ACCEPT_CHECKS.map((k) => (
            <label key={k} className="check-row" data-tip={t(`accept.${k}_tip`)}>
              <input type="checkbox" checked={checks.includes(k)} onChange={() => setChecks(checks.includes(k) ? checks.filter((x) => x !== k) : [...checks, k])} />
              {t(`accept.${k}`)}
              {k === "fields" && <button className="link-btn small" onClick={(e) => { e.preventDefault(); openPanel("metadata"); }}>{t("panel.metadata")}</button>}
              {k === "source" && <button className="link-btn small" onClick={(e) => { e.preventDefault(); openPanel("source_text"); }}>{t("panel.source_text")}</button>}
            </label>))}
        </section>)}
      {missing.length > 0 && (
        <div className="notice bad missing-notice"><i className="ti ti-alert-circle" aria-hidden="true" />
          {t("request.missing_notice", { fields: missing.map((c) => label(d.fields.find((f) => f.code === c) || { code: c })).join(t("punct.list_sep")) })}</div>)}
      {err && <p className="error small">{err}</p>}
      {(d.editable || d.allowed_actions.length > 0) && (
        <div className="action-bar">
          {d.editable && <button className="chip" disabled={!dirty} onClick={save}>{t("button.save_draft")}</button>}
          {canCancel && <button className="chip" onClick={() => askConfirm(t("request.cancel_confirm"), t("request.cancel"), t("button.cancel"), true).then((yes) => yes && act("RECALL", t("request.cancel_reason")))}>{t("request.cancel")}</button>}
          <span className="grow" />
          {d.allowed_actions.filter((a) => !(canCancel && a === "RECALL")).map((a) => (
            <button key={a} className={`chip ${ACTION_TONE[a] || "primary"}`} disabled={a === "ACCEPT" && accepting && checks.length < ACCEPT_CHECKS.length}
              data-tip={a === "ACCEPT" && accepting && checks.length < ACCEPT_CHECKS.length ? t("accept.need_all") : undefined}
              onClick={() => (a === "RETURN" || a === "RECALL" ? setReasonFor(a)
                : act(a, a === "ACCEPT" && accepting ? `${t("accept.title")}${t("punct.colon")}${ACCEPT_CHECKS.map((k) => t(`accept.${k}`)).join(t("punct.list_sep"))}` : undefined))}>{enumLabel("workflow_action", a)}</button>
          ))}
        </div>
      )}
      {reasonFor && (
        <div className="why-box">
          <input className="input" autoFocus placeholder={t(reasonFor === "RETURN" ? "request.return_reason" : "request.recall_reason")}
            value={reason} onChange={(e) => setReason(e.target.value)} />
          <button className="chip" onClick={() => setReasonFor(null)}>{t("button.cancel")}</button>
          <button className="chip primary" disabled={!reason.trim()} onClick={() => act(reasonFor, reason)}>{t("button.confirm")}</button>
        </div>
      )}
      {toast}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="muted">{children}</p>;
}


type BackfillRow = { version_id: string; asset_id: string; title_en: string; title_zh: string | null; version_number: string; value: unknown };

/** Field change: the value stream fills the new field for each of its effective sources; others see progress. */
function BackfillTable({ id }: { id: string }) {
  const { t, lang } = useI18n();
  const [d, setD] = useState<{ field_code: string; rows: BackfillRow[]; editable: boolean } | null>(null);
  const [vals, setVals] = useState<Record<string, string>>({});
  const load = () => api<typeof d>(`/api/platform/requests/${id}/backfill`).then((x) => { setD(x); setVals({}); });
  useEffect(() => { load(); }, [id]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (!d) return null;
  const v = (r: BackfillRow) => (r.version_id in vals ? vals[r.version_id] : (r.value as string) ?? "");
  const n = d.rows.filter((r) => String(v(r)).trim()).length;
  return (
    <section className="form-sec">
      <div className="sec-head"><h3>{t("backfill.title")}</h3><span className="small muted">{t("backfill.progress", { n: String(n), m: String(d.rows.length) })}</span>
        <span className="mono small muted">{d.field_code}</span></div>
      {d.editable && <p className="notice-line"><i className="ti ti-info-circle" aria-hidden="true" />{t("backfill.hint")}</p>}
      <table className="table"><tbody>{d.rows.map((r) => (
        <tr key={r.version_id}><td>{(lang === "zh" && r.title_zh) || r.title_en}<div className="small muted mono">{r.version_id}</div></td>
          <td>{d.editable ? <input className="input" value={String(v(r))} onChange={(e) => setVals({ ...vals, [r.version_id]: e.target.value })} />
            : <span className={String(v(r)).trim() ? "" : "muted"}>{String(v(r)) || "—"}</span>}</td></tr>))}</tbody></table>
      {d.editable && <div className="row-end"><button className="chip primary" disabled={!Object.keys(vals).length}
        onClick={() => api(`/api/platform/requests/${id}/backfill`, { method: "PUT", body: JSON.stringify({ values: vals }) }).then(load)}>{t("backfill.save")}</button></div>}
    </section>
  );
}
