// Side panel of a request: Compare (all fields / version compare), Original, Discussion.
import { useEffect, useRef, useState } from "react";
import { api, Me, session } from "../api";
import { useI18n } from "../i18n";
import { FilePdfView, openPdf, PdfView } from "../assistant/PdfView";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { Detail, Field, fmtValue, Revision, useFieldLabel, vsFieldApplies } from "./Requests";

const PARTY_DEPT: Record<string, string> = { VS: "RC_FCC", KM: "RC_KM", TT: "KDE" };

export function CompareTab({ d, me, focusField, setFocusField }: {
  d: Detail; me: Me; focusField: string | null; setFocusField: (c: string | null) => void;
}) {
  const { t, enumLabel, lang } = useI18n();
  const label = useFieldLabel();
  const field = (code: string) => label(d.fields.find((f) => f.code === code) || { code });
  const shown = (f: Field) => lang !== "en" || !f.code.endsWith("_zh");      // the English interface shows no Chinese titles
  const [mode, setMode] = useState<"fields" | "versions">("fields");
  const sep = t("punct.list_sep");
  const groups: [string, Field[]][] = (["VS", "KM", "TT", "SYS"] as const).map((p) => [p, d.fields.filter((f) => f.filled_by === p && shown(f) && (p !== "VS" || vsFieldApplies(f.code, d.request_type)))]);
  const changed = d.fields.filter((f) => f.changed && shown(f));
  const rev = (d.details.revision_table as Revision[] | undefined) || [];
  return (
    <div className="pf">
      <div className="seg small-seg">
        <button className={mode === "fields" ? "on" : ""} onClick={() => setMode("fields")}>{t("panel.all_fields")}</button>
        <button className={mode === "versions" ? "on" : ""} onClick={() => setMode("versions")}>{t("panel.version_compare")}</button>
      </div>
      {mode === "fields" ? groups.map(([p, fs]) => (
        <section key={p}>
          <h4 className="pf-group">{enumLabel("party", p)}{p === me.account.party && <span className="mtag info">{t("panel.mine")}</span>}</h4>
          {fs.map((f) => {
            const v = fmtValue(f.value, f, enumLabel, sep);
            const own = f.filled_by === me.account.party && d.editable;
            return (
              <div key={f.code} className={`pf-row ${focusField === f.code ? "focus" : ""} ${f.changed ? "changed" : ""} ${own ? "own" : ""}`}
                onClick={() => own && setFocusField(f.code)}>
                <span className="pf-label">{field(f.code)}</span>
                <span className="pf-value">
                  {v ? <span className="pf-v">{v.length > 160 ? v.slice(0, 160) + "…" : v}</span>
                    : <span className="muted">{p === "SYS" ? t("panel.system_generated") : t("panel.to_fill", { dept: enumLabel("department", PARTY_DEPT[p]) })}</span>}
                  {v && <span className="pf-src small">{f.source === "inherited" ? t("panel.src_inherited") : f.filled_by === "SYS" ? t("panel.system_generated")
                    : t("panel.src_filled", { party: enumLabel("party", f.filled_by) })}{f.changed && <b className="changed-mark"> · {t("panel.changed")}</b>}</span>}
                </span>
              </div>
            );
          })}
        </section>
      )) : (
        <section>
          <p className="small muted">{d.previous_version ? t("panel.compare_with", { v: d.previous_version }) : t("panel.no_previous")}</p>
          {changed.length === 0 && rev.length === 0 && <p className="muted">{t("panel.no_changes")}</p>}
          {changed.map((f) => (
            <div key={f.code} className="pf-row changed"><span className="pf-label">{field(f.code)}</span>
              <span className="pf-value"><span className="pf-v">{fmtValue(f.value, f, enumLabel, sep)}</span></span></div>
          ))}
          {rev.length > 0 && <>
            <h4 className="pf-group">{field("revision_table")}</h4>
            {rev.map((r, i) => (
              <div key={i} className="pf-row"><span className="pf-label">{r.clause}</span>
                <span className="pf-value"><span className={`mtag change-${r.change.toLowerCase()}`}>{enumLabel("change_marker", r.change)}</span> {r.summary}</span></div>
            ))}
          </>}
        </section>
      )}
      <Corrections d={d} me={me} />
    </div>
  );
}

export function OriginalTab({ d }: { d: Detail }) {
  const { t } = useI18n();
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [side, setSide] = useState(false);
  const file = d.files[0];
  return (
    <div className="pf">
      {file ? (
        <div className="file-row"><i className="ti ti-file-upload" aria-hidden="true" />
          <span className="grow ellipsis">{t("panel.uploaded_version", { name: file.file_name })}</span>
          <button className="chip accent" onClick={() => setSide(true)}><i className="ti ti-columns-2" aria-hidden="true" />{t("panel.source_text")}</button>
        </div>
      ) : <p className="small muted">{t("panel.no_upload")}</p>}
      {d.previous_version ? (
        <>
          <p className="small muted">{t("panel.current_original", { v: d.previous_version })}</p>
          <PdfView versionId={d.previous_version} rects={null} page={page} width={330} onPages={setPages} />
          <div className="change-nav">
            <button className="icon-btn" disabled={page <= 1} onClick={() => setPage(page - 1)}><i className="ti ti-chevron-left" aria-hidden="true" /></button>
            <span className="small">{page} / {pages}</span>
            <button className="icon-btn" disabled={page >= pages} onClick={() => setPage(page + 1)}><i className="ti ti-chevron-right" aria-hidden="true" /></button>
          </div>
        </>
      ) : !file && <p className="muted">{t("panel.no_original")}</p>}
      {side && file && <SideBySide d={d} onClose={() => setSide(false)} />}
    </div>
  );
}

/** Source compare: the uploaded file and the current version side by side, each with its own paging and zoom.
 *  Both are drawn in the page, view only: no download or print, as for any classified source. */
function SideBySide({ d, onClose }: { d: Detail; onClose: () => void }) {
  const { t } = useI18n();
  const [doc, setDoc] = useState<PDFDocumentProxy | null | "error">(null);
  const file = d.files[0];
  useEffect(() => {
    fetch(`/api/platform/requests/${d.request_id}/files/${file.file_id}`, { headers: { Authorization: `Bearer ${session.get()}` } })
      .then((r) => r.arrayBuffer()).then(openPdf).then(setDoc).catch(() => setDoc("error"));
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [d.request_id, file.file_id, onClose]);
  return (
    <div className="compare" role="dialog">
      <div className="compare-head">
        <b>{t("panel.source_text")}{t("punct.colon")}{(d.details.title_zh as string) || d.title}</b>
        <span className="compare-tools">
          <span className="small muted"><i className="ti ti-lock" aria-hidden="true" /> {t("panel.view_only")}</span>
          <button className="chip accent big" onClick={onClose}><i className="ti ti-arrow-left" aria-hidden="true" />{t("button.back")}</button>
        </span>
      </div>
      <div className={`compare-body ${d.previous_version ? "two" : "one"}`}>
        <DocPane label={t("panel.uploaded_version", { name: file.file_name })} pages={doc && doc !== "error" ? doc.numPages : 1}
          body={(page, width, zoom) => doc === "error" ? <p className="muted small pad">{t("source.no_preview")}</p>
            : doc ? <FilePdfView doc={doc} page={page} width={width} zoom={zoom} /> : <p className="muted small pad">{t("source.loading")}</p>} />
        {d.previous_version && <DocPane label={t("panel.current_original", { v: d.previous_version })}
          body={(page, width, zoom, setPages) => <PdfView versionId={d.previous_version!} rects={null} page={page} width={width} zoom={zoom} onPages={setPages} />} />}
      </div>
    </div>
  );
}

const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2];

/** One side of the source compare: page through and zoom (fit width by default). */
function DocPane({ label, pages: fixed, body }: {
  label: string; pages?: number;
  body: (page: number, width: number | undefined, zoom: number | undefined, setPages: (n: number) => void) => React.ReactNode;
}) {
  const { t } = useI18n();
  const box = useRef<HTMLDivElement>(null);
  const [cw, setCw] = useState(600);
  const [zoom, setZoom] = useState<number | null>(null);      // null: fit width
  const [page, setPage] = useState(1);
  const [n, setN] = useState(1);
  const pages = fixed ?? n;
  useEffect(() => {
    if (!box.current) return;
    const ro = new ResizeObserver(([e]) => setCw(Math.max(240, Math.floor(e.contentRect.width) - 24)));
    ro.observe(box.current);
    return () => ro.disconnect();
  }, []);
  const i = zoom === null ? -1 : ZOOMS.indexOf(zoom);
  const fitZoom = cw / 794;      // A4 at 100% is about 794 CSS pixels wide
  const step = (dir: number) => {
    const cur = zoom ?? fitZoom;
    const next = dir > 0 ? ZOOMS.find((z) => z > cur + 0.01) : [...ZOOMS].reverse().find((z) => z < cur - 0.01);
    if (next) setZoom(next);
  };
  return (
    <section className="compare-pane">
      <div className="pane-bar">
        <h4 className="cmp-label grow ellipsis">{label}</h4>
        <button className="icon-btn" disabled={page <= 1} onClick={() => setPage(page - 1)} aria-label={t("source.prev_page")}><i className="ti ti-chevron-left" aria-hidden="true" /></button>
        <span className="small">{page} / {pages}</span>
        <button className="icon-btn" disabled={page >= pages} onClick={() => setPage(page + 1)} aria-label={t("source.next_page")}><i className="ti ti-chevron-right" aria-hidden="true" /></button>
        <span className="bar-sep" />
        <button className="icon-btn" data-tip={t("source.zoom_out")} disabled={i === 0} onClick={() => step(-1)}><i className="ti ti-zoom-out" aria-hidden="true" /></button>
        <span className="small zoom-val">{Math.round((zoom ?? fitZoom) * 100)}%</span>
        <button className="icon-btn" data-tip={t("source.zoom_in")} disabled={i === ZOOMS.length - 1} onClick={() => step(1)}><i className="ti ti-zoom-in" aria-hidden="true" /></button>
        <button className={`chip small ${zoom === null ? "set" : ""}`} onClick={() => setZoom(null)}>{t("source.fit_width")}</button>
      </div>
      <div className="cmp-pdf" ref={box}>
        {body(page, zoom === null ? cw : undefined, zoom ?? undefined, setN)}
      </div>
    </section>
  );
}

type Msg = { message_id: number; account_id: string | null; text: string; text_en: string | null; kind: string; created_at: string };

const ACCOUNT_DEPT: Record<string, string> = { "fcc-vs-demo": "RC_FCC", "rc-km-demo": "RC_KM", "kde-tt-demo": "KDE" };
const DEPT_ACCOUNT: Record<string, string> = { RC_FCC: "fcc-vs-demo", RC_KM: "rc-km-demo", KDE: "kde-tt-demo" };
const DEPT_TONE: Record<string, string> = { RC_FCC: "vs", RC_KM: "km", KDE: "tt" };
const PARTY_OF: Record<string, string> = { "fcc-vs-demo": "VS", "rc-km-demo": "KM", "kde-tt-demo": "TT" };

/** Work discussion in chat style: my messages and my workflow actions on the right, others on the left with avatar. */
export function DiscussionTab({ d, me }: { d: Detail; me: Me }) {
  const { t, lang, accountName, enumLabel } = useI18n();
  const label = useFieldLabel();
  const field = (code: string) => label(d.fields.find((f) => f.code === code) || { code });
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const load = () => api<Msg[]>(`/api/platform/requests/${d.request_id}/messages`).then(setMsgs).catch(() => undefined);
  useEffect(() => { load(); }, [d.request_id]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [msgs.length]);
  const send = () => text.trim() && api(`/api/platform/requests/${d.request_id}/messages`, { method: "POST", body: JSON.stringify({ text }) })
    .then(() => { setText(""); load(); });
  const avatar = (id: string | null) => {
    const dept = id ? ACCOUNT_DEPT[id] : "";
    return <span className={`avatar sm av-${DEPT_TONE[dept] || "sys"}`}>{accountName(id || "").slice(0, 1)}</span>;
  };
  const sysBody = (m: Msg) => {
    const [action, stage, reason] = ((lang === "en" && m.text_en) || m.text).split("|");
    if (action.startsWith("FROM_")) return { tone: "info", head: <>{t(action === "FROM_GAP" ? "discussion.from_gap" : "discussion.from_ticket")} <span className="mono">{stage}</span></>, reason };
    if (action.endsWith("_CORRECTION")) return { tone: action === "FIX_CORRECTION" ? "ok" : "warn", head: <>{enumLabel("audit_action", action)} · {field(stage)}</>, reason };
    const tone = action === "RETURN" || action === "RECALL" ? "bad" : "ok";
    return { tone, head: <>{enumLabel("workflow_action", action)} · {enumLabel("workflow_stage", stage)}</>, reason };
  };
  return (
    <div className="pf discussion">
      <div className="members">
        <span className="small muted">{t("discussion.participants")}</span>
        <span className="av-stack">
          {["RC_FCC", "RC_KM", "KDE"].map((x) => (
            <span key={x} data-tip={t("discussion.member_tip", { dept: enumLabel("department", x), who: accountName(DEPT_ACCOUNT[x]) })}>{avatar(DEPT_ACCOUNT[x])}</span>
          ))}
          <span className="avatar sm av-add" data-tip={`${t("discussion.add_member")}${t("punct.colon")}${t("extension.tooltip")}`}><i className="ti ti-plus" aria-hidden="true" /></span>
        </span>
      </div>
      <div className="thread chat">
        {msgs.length === 0 && <p className="muted small">{t("discussion.empty")}</p>}
        {msgs.map((m) => {
          const mine = m.account_id === me.account.account_id;
          const who = accountName(m.account_id || "");
          const party = m.account_id && ACCOUNT_DEPT[m.account_id] ? enumLabel("party", PARTY_OF[m.account_id]) : who;
          const dept = m.account_id && ACCOUNT_DEPT[m.account_id] ? enumLabel("department", ACCOUNT_DEPT[m.account_id]) : "";
          const sys = m.kind === "SYSTEM" ? sysBody(m) : null;
          return (
            <div key={m.message_id} className={`msg ${mine ? "mine" : ""}`}>
              {!mine && avatar(m.account_id)}
              <div className="msg-col">
                <div className="small muted msg-who" data-tip={dept ? `${who}${t("punct.colon")}${dept}` : undefined}>{mine ? t("discussion.me") : party}</div>
                {sys ? (
                  <div className={`sys-block ${sys.tone}`}><b>{sys.head}</b>{sys.reason && <div>{sys.reason}</div>}</div>
                ) : <div className="bubble">{(lang === "en" && m.text_en) || m.text}</div>}
                <div className="small muted">{m.created_at.slice(0, 16).replace("T", " ")}</div>
              </div>
            </div>
          );
        })}
        <div ref={end} />
      </div>
      <div className="msg-input">
        <textarea className="input" rows={2} placeholder={t("discussion.placeholder")} value={text} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} />
        <button className="send" disabled={!text.trim()} onClick={send} aria-label={t("ask.send")}><i className="ti ti-arrow-up" aria-hidden="true" /></button>
      </div>
      <p className="small muted">{t("discussion.audit_note")}</p>
    </div>
  );
}


type Corr = { correction_id: number; field_code: string; to_party: string; to_dept: string; reason: string; status: string;
  raised_by: string; raised_at: string; reply: string | null };

/** Bottom of Compare: Fix (corrections addressed to me) and Raise correction (a field another party fills). */
function Corrections({ d, me }: { d: Detail; me: Me }) {
  const { t, enumLabel, accountName } = useI18n();
  const label = useFieldLabel();
  const [rows, setRows] = useState<Corr[]>([]);
  const [mode, setMode] = useState<"" | "raise" | "fix">("");
  const [showList, setShowList] = useState(false);
  const [code, setCode] = useState("");
  const [text, setText] = useState("");
  const [values, setValues] = useState<Record<number, string>>({});
  const [err, setErr] = useState("");
  const party = me.account.party || "";
  const load = () => api<Corr[]>(`/api/platform/requests/${d.request_id}/corrections`).then(setRows).catch(() => undefined);
  useEffect(() => { load(); }, [d.request_id, d.open_corrections]);   // eslint-disable-line react-hooks/exhaustive-deps
  const others = d.fields.filter((f) => f.filled_by !== party && f.filled_by !== "SYS" && (f.filled_by !== "VS" || vsFieldApplies(f.code, d.request_type) || f.label_en));
  const forMe = rows.filter((c) => c.status === "OPEN" && c.to_party === party && c.to_dept === me.account.department);
  const done = () => { setMode(""); setText(""); setCode(""); setErr(""); load(); window.dispatchEvent(new Event("provena:reload-request")); };
  const fail = (e: Error) => setErr(e.message);
  const byCode = (c: string) => d.fields.find((f) => f.code === c) || { code: c };
  return (
    <div className="corr">
      {rows.length > 0 && <>
        <button className="pf-group fold" onClick={() => setShowList(!showList)} aria-expanded={showList}>
          <i className={`ti ti-chevron-${showList ? "down" : "right"}`} aria-hidden="true" />{t("correction.list")}<span className="badge grey-badge">{rows.length}</span>
        </button>
        {showList && rows.map((c) => (
          <div key={c.correction_id} className="corr-row small">
            <span className={`mtag ${c.status === "OPEN" ? "warn" : c.status === "FIXED" ? "ok" : "grey"}`}>{enumLabel("correction_status", c.status)}</span>
            <b>{label(byCode(c.field_code))}</b> {c.reason}
            <div className="muted">{t("correction.by", { who: accountName(c.raised_by), dept: enumLabel("department", c.to_dept) })} · {c.raised_at.slice(0, 10)}{c.reply && <> · {c.reply}</>}</div>
          </div>))}
      </>}
      {mode === "raise" && (
        <div className="why-box column">
          <select className="input" value={code} onChange={(e) => setCode(e.target.value)}>
            <option value="">{t("correction.field")}</option>
            {others.map((f) => <option key={f.code} value={f.code}>{enumLabel("party", f.filled_by)} · {label(f)}</option>)}
          </select>
          {code && <p className="small muted">{t("correction.routed", { dept: enumLabel("party", (byCode(code) as Field).filled_by) })}</p>}
          <textarea className="input" rows={2} placeholder={t("correction.reason")} value={text} onChange={(e) => setText(e.target.value)} />
          <div className="row-end"><button className="chip" onClick={() => setMode("")}>{t("button.cancel")}</button>
            <button className="chip primary" disabled={!code || !text.trim()} onClick={() => api(`/api/platform/requests/${d.request_id}/corrections`,
              { method: "POST", body: JSON.stringify({ field_code: code, reason: text }) }).then(done).catch(fail)}>{t("button.confirm")}</button></div>
        </div>
      )}
      {mode === "fix" && (forMe.length === 0 ? <p className="small muted">{t("correction.none_for_me")}</p> : forMe.map((c) => (
        <div key={c.correction_id} className="why-box column">
          <div className="small"><b>{label(byCode(c.field_code))}</b> · {c.reason}</div>
          <input className="input" placeholder={t("correction.new_value")} value={values[c.correction_id] ?? ""}
            onChange={(e) => setValues({ ...values, [c.correction_id]: e.target.value })} />
          <div className="row-end">
            <button className="chip" disabled={!(values[c.correction_id] || "").trim()} onClick={() => api(`/api/platform/corrections/${c.correction_id}/reject`,
              { method: "POST", body: JSON.stringify({ reason: values[c.correction_id] }) }).then(done).catch(fail)}>{t("correction.reject")}</button>
            <button className="chip primary" disabled={!(values[c.correction_id] || "").trim()} onClick={() => api(`/api/platform/corrections/${c.correction_id}/fix`,
              { method: "POST", body: JSON.stringify({ value: values[c.correction_id] }) }).then(done).catch(fail)}>{t("correction.fix")}</button>
          </div>
        </div>)))}
      {err && <p className="error small">{err}</p>}
      <div className="corr-bar">
        <button className={`chip ${forMe.length ? "warn-on" : ""}`} onClick={() => setMode(mode === "fix" ? "" : "fix")}>
          <i className="ti ti-pencil" aria-hidden="true" />{t("correction.fix")}{forMe.length > 0 && <span className="badge">{forMe.length}</span>}</button>
        <button className="chip" onClick={() => setMode(mode === "raise" ? "" : "raise")}><i className="ti ti-flag" aria-hidden="true" />{t("correction.raise")}</button>
      </div>
    </div>
  );
}
