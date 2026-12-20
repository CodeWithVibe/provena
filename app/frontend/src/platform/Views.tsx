// Read views shared by the platform roles: lifecycle management (progress and calendar), asset catalogue, glossary, graph, metadata standard,
// and the policy queries a department answers.
import { Fragment, useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { api, ApiError, Me } from "../api";
import { useI18n } from "../i18n";
import { GraphView } from "../assistant/GraphView";
import { Brief, NewRequest, RequestRow, VS_FIELDS } from "./Requests";

const STATUS_TONE: Record<string, string> = {
  EFFECTIVE: "ok", PENDING_EFFECTIVE: "info", SUPERSEDED: "grey", EXPIRED: "grey", WITHDRAWN: "bad", ARCHIVED: "grey",
  DRAFT: "grey", APPROVED: "info",
};
const EVENT_TONE: Record<string, string> = { EFFECTIVE: "ok", EXPIRY: "grey", WITHDRAWAL: "bad", REVIEW: "warn" };

export function StatusTag({ s }: { s: string }) {
  const { enumLabel } = useI18n();
  return <span className={`mtag ${STATUS_TONE[s] || "grey"}`}>{enumLabel("lifecycle_status", s)}</span>;
}

type Ev = { kind: string; date: string; version_id: string; asset_id: string; title_en: string; title_zh: string | null;
  version_number: string; owner_dept: string; mine: boolean; soon: boolean; overdue: boolean };

const GROUPS = ["IN_PROGRESS", "PENDING_EFFECTIVE", "EFFECTIVE", "RECALLED"];
const GROUP_TONE: Record<string, string> = { IN_PROGRESS: "info", PENDING_EFFECTIVE: "teal", EFFECTIVE: "ok", RECALLED: "dark" };
// calendar indicators: each filters the reminder list on the right
const CAL_CARDS: { key: string; tone: string; test: (e: Ev) => boolean }[] = [
  { key: "effective_30", tone: "ok", test: (e) => e.kind === "EFFECTIVE" && e.soon },
  { key: "expiry_30", tone: "warn", test: (e) => e.kind === "EXPIRY" && e.soon },
  { key: "review_30", tone: "info", test: (e) => e.kind === "REVIEW" && e.soon },
  { key: "review_overdue", tone: "bad", test: (e) => e.overdue },
];

/** Lifecycle management in two parts: change progress (where each submitted request stands in the workflow) and the
 * lifecycle calendar (effective, expiry, withdrawal and review dates of assets). The value stream sees its own
 * department's items; Knowledge Management and the tech team see all. */
export function Lifecycle({ me }: { me: Me }) {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "calendar" ? "calendar" : "progress";
  const f = params.get("f") || "";
  const set = (next: Record<string, string>) => setParams(next, { replace: true });
  const [rows, setRows] = useState<Brief[] | null>(null);
  const [cal, setCal] = useState<{ today: string; events: Ev[] } | null>(null);
  const load = () => api<Brief[]>("/api/platform/requests?box=lifecycle").then(setRows).catch(() => setRows([]));
  useEffect(() => {
    load();
    api<{ today: string; events: Ev[] }>("/api/platform/calendar").then(setCal).catch(() => undefined);
  }, []);
  if (!rows || !cal) return <div className="page" />;
  const vs = me.account.party === "VS";
  const evs = cal.events.filter((e) => !vs || e.mine);
  const parts = [
    { key: "progress", icon: "progress-check", go: {} as Record<string, string> },
    { key: "calendar", icon: "calendar-event", go: { tab: "calendar" } },
  ];
  return (
    <div className="page">
      <div className="page-head"><h2>{t("menu.lifecycle_management")}</h2></div>
      <div className="part-switch">
        {parts.map((x) => (
          <button key={x.key} className={`part ${tab === x.key ? "on" : ""}`} onClick={() => set(x.go)}>
            <i className={`ti ti-${x.icon}`} aria-hidden="true" />
            <span><b>{t(`lifecycle.tab_${x.key}`)}</b><span className="small muted">{t(`lifecycle.tab_${x.key}_desc`)}</span></span>
          </button>
        ))}
      </div>
      {tab === "progress" ? <ChangeProgress me={me} rows={rows} f={f} set={set} reload={load} />
        : <LifecycleCalendar today={cal.today} events={evs} f={f} set={set} />}
    </div>
  );
}

function ChangeProgress({ me, rows, f, set, reload }: { me: Me; rows: Brief[]; f: string; set: (x: Record<string, string>) => void; reload: () => void }) {
  const { t, enumLabel } = useI18n();
  const navigate = useNavigate();
  const count = (g: string) => rows.filter((r) => r.group === g).length;
  const on = GROUPS.includes(f) ? f : "";
  const list = on ? rows.filter((r) => r.group === on) : rows;
  return (
    <>
      <div className="kpi-row">
        {GROUPS.map((g) => (
          <button key={g} className={`kpi link ${count(g) ? GROUP_TONE[g] : "zero"} ${on === g ? "selected" : ""}`} data-tip={t("request.card_filter_tip")}
            onClick={() => set(on === g ? {} : { f: g })}>
            <span className="small muted">{enumLabel("lifecycle_group", g)}</span><b>{count(g)}</b>
          </button>
        ))}
      </div>
      <div className="list-head">
        <b>{on ? enumLabel("lifecycle_group", on) : t("request.filter_all")}</b><span className="muted">{list.length}</span>
        {on && <button className="link-btn small" onClick={() => set({})}>{t("request.show_all")}</button>}
      </div>
      {list.length === 0 ? <p className="muted">{t("request.none")}</p>
        : list.map((r) => <RequestRow key={r.request_id} r={r} me={me} showHandler onChanged={reload} onOpen={() => navigate(`/platform/request?id=${r.request_id}`)} />)}
    </>
  );
}

function LifecycleCalendar({ today, events, f, set }: { today: string; events: Ev[]; f: string; set: (x: Record<string, string>) => void }) {
  const { t, lang, enumLabel } = useI18n();
  const navigate = useNavigate();
  const open = (e: Ev) => navigate(`/platform/asset_catalogue?q=${encodeURIComponent(e.asset_id)}`);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [day, setDay] = useState("");
  const [y, m] = month.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const lead = (first.getUTCDay() + 6) % 7;
  const shift = (n: number) => { const d = new Date(Date.UTC(y, m - 1 + n, 1)); setMonth(d.toISOString().slice(0, 7)); };
  const inMonth = events.filter((e) => e.date.startsWith(month));
  const card = CAL_CARDS.find((c) => c.key === (f === "soon" ? "effective_30" : f === "overdue" ? "review_overdue" : f));
  const list = day ? events.filter((e) => e.date === day) : card ? events.filter(card.test) : events.filter((e) => e.soon || e.overdue);
  const title = (e: Ev) => (lang === "zh" && e.title_zh) || e.title_en;
  const kindLabel = (k: string) => t(`calendar.${k.toLowerCase()}`);
  const pick = (next: Record<string, string>) => { setDay(""); set({ tab: "calendar", ...next }); };
  const pop = (e: Ev) => (
    <span className="cal-pop">
      <b>{title(e)}</b>
      <span>{kindLabel(e.kind)} {e.date}{e.overdue ? ` ${t("calendar.overdue")}` : ""}</span>
      <span className="muted">{e.asset_id} v{e.version_number}</span>
      <span className="muted">{enumLabel("department", e.owner_dept)}</span>
    </span>
  );
  return (
    <>
      <div className="kpi-row">
        {CAL_CARDS.map((c) => {
          const n = events.filter(c.test).length;
          const sel = card?.key === c.key && !day;
          return (
            <button key={c.key} className={`kpi link ${n ? c.tone : "zero"} ${sel ? "selected" : ""}`} data-tip={t(`stat.${c.key}_def`)}
              onClick={() => pick(sel ? {} : { f: c.key })}>
              <span className="small muted">{t(`stat.${c.key}`)}</span><b>{n}</b>
            </button>
          );
        })}
      </div>
      <div className="cal-wrap">
        <section className="cal-card">
          <div className="cal-head">
            <button className="icon-btn" onClick={() => shift(-1)}><i className="ti ti-chevron-left" aria-hidden="true" /></button>
            <b>{month}</b>
            <button className="icon-btn" onClick={() => shift(1)}><i className="ti ti-chevron-right" aria-hidden="true" /></button>
            <span className="grow" />
            <button className="chip" disabled={month === today.slice(0, 7)} onClick={() => setMonth(today.slice(0, 7))}>{t("calendar.today")}</button>
          </div>
          <div className="cal-grid compact">
            {[0, 1, 2, 3, 4, 5, 6].map((i) => <div key={i} className="cal-wd small muted">{t(`calendar.wd${i}`)}</div>)}
            {Array.from({ length: lead }).map((_, i) => <div key={`l${i}`} className="cal-cell empty" />)}
            {Array.from({ length: days }).map((_, i) => {
              const d = `${month}-${String(i + 1).padStart(2, "0")}`;
              const evs = inMonth.filter((e) => e.date === d);
              return (
                <button key={d} className={`cal-cell ${d === today ? "today" : ""} ${evs.length ? "has" : ""} ${day === d ? "picked" : ""}`}
                  onClick={() => setDay(day === d ? "" : d)}>
                  <span className="small cal-day" data-tip={d === today ? t("calendar.today_tip") : undefined}>{i + 1}</span>
                  <span className="cal-dots">
                    {evs.map((e, j) => <span key={j} className="cal-ev dot-only"><span className={`cal-dot ${EVENT_TONE[e.kind]}`} />{pop(e)}</span>)}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="legend-row small">
            {["EFFECTIVE", "EXPIRY", "WITHDRAWAL", "REVIEW"].map((k) => <span key={k}><span className={`cal-dot ${EVENT_TONE[k]}`} />{kindLabel(k)}</span>)}
            <span><span className="cal-today-mark" />{t("calendar.today_tip")}</span>
          </div>
          <p className="small muted">{t("calendar.hint")}</p>
        </section>
        <section className="cal-card cal-list">
          <div className="list-head">
            <b>{day ? t("calendar.day_title", { date: day }) : card ? t(`stat.${card.key}`) : t("calendar.upcoming")}</b>
            <span className="muted">{list.length}</span>
            {!day && !card && <span className="small muted">{t("calendar.upcoming_sub")}</span>}
            {(day || card) && <button className="link-btn small" onClick={() => pick({})}>{t("request.show_all")}</button>}
          </div>
          {list.length === 0 ? <p className="muted">{t("request.none")}</p> : (
            <table className="table">
              <thead><tr><th>{t("calendar.col_kind")}</th><th>{t("calendar.col_date")}</th><th>{t("calendar.col_asset")}</th><th>{t("calendar.col_dept")}</th></tr></thead>
              <tbody>
                {list.map((e, i) => (
                  <tr key={i} className="clickable" data-tip={t("calendar.open_hint")} onClick={() => open(e)}>
                    <td><span className={`cal-dot ${EVENT_TONE[e.kind]}`} />{kindLabel(e.kind)}</td>
                    <td className={e.overdue ? "bad-text" : ""}>{e.date}{e.overdue ? ` ${t("calendar.overdue")}` : ""}</td>
                    <td>{title(e)} <span className="muted small">{e.asset_id} v{e.version_number}</span></td>
                    <td className="small">{enumLabel("department", e.owner_dept)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </>
  );
}

type AssetRow = { version_id: string; asset_id: string; title_en: string; title_zh: string | null; version_number: string;
  classification: string; lifecycle_status: string; region: string[]; effective_date: string | null; next_review_date: string | null;
  last_review_date: string | null; expiry_date: string | null; withdrawal_date: string | null; supersedes: string | null;
  superseded_by: string | null; change_type: string | null; review_cycle: number | null; licence_type: string; ai_use_permitted: string;
  normative_status: string; source_type: string; issuing_body: string | null; asset_type: string; owner_dept: string; steward_dept: string;
  open_request: string | null; open_request_type: string | null; open_request_stage: string | null };

const CHANGE_TYPES = ["NEW_VERSION", "EXTENSION", "WITHDRAWAL", "CHANGE_REQUEST"];

/** Asset catalogue: every version with its lifecycle, ownership, access and licence. A version under change is marked in
 *  front; a row opens its lifecycle: the version chain, key dates, change history and, for the owner, how to change it. */
export function Catalogue({ me }: { me: Me }) {
  const { t, lang, enumLabel, field } = useI18n();
  const navigate = useNavigate();
  const [rows, setRows] = useState<AssetRow[]>([]);
  const [hidden, setHidden] = useState(0);
  const [reqs, setReqs] = useState<Brief[]>([]);
  const [params] = useSearchParams();
  const [q, setQ] = useState(params.get("q") || "");
  const [status, setStatus] = useState("");
  const [sort, setSort] = useState<keyof AssetRow>("asset_id");
  const [open, setOpen] = useState<string | null>(null);
  const [change, setChange] = useState<{ type: string; asset: string } | null>(null);
  const [today, setToday] = useState("");
  useEffect(() => {
    api<{ items: AssetRow[]; outside_access_count: number }>("/api/platform/assets").then((x) => { setRows(x.items); setHidden(x.outside_access_count); });
    api<Brief[]>("/api/platform/requests?box=lifecycle").then(setReqs).catch(() => undefined);
    api<{ today: string }>("/api/platform/calendar").then((x) => setToday(x.today)).catch(() => undefined);
  }, []);
  const title = (r: AssetRow) => (lang === "zh" && r.title_zh) || r.title_en;
  const shown = useMemo(() => rows
    .filter((r) => (!status || r.lifecycle_status === status) && (!q || `${r.asset_id} ${r.title_en} ${r.title_zh || ""}`.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => String(a[sort] ?? "").localeCompare(String(b[sort] ?? ""))), [rows, q, status, sort]);
  const th = (k: keyof AssetRow, label: string, tip?: string) => (
    <th className="sortable nowrap" data-tip={tip || t("catalogue.sort_tip")} onClick={() => setSort(k)}>{label}{sort === k && <i className="ti ti-arrow-down" aria-hidden="true" />}</th>);
  const vs = me.account.party === "VS";
  const mineOwner = (r: AssetRow) => vs && r.owner_dept === me.account.department && r.asset_id.startsWith("INT-");
  const detail = (r: AssetRow) => {
    const chain = rows.filter((x) => x.asset_id === r.asset_id);
    const history = reqs.filter((x) => x.asset_id === r.asset_id);
    const dates: [string, string | null, string][] = [
      ["effective_date", r.effective_date, "ok"], ["last_review_date", r.last_review_date, ""], ["next_review_date", r.next_review_date,
        r.next_review_date && today && r.next_review_date < today ? "bad" : "warn"],
      ["expiry_date", r.expiry_date, "grey"], ["withdrawal_date", r.withdrawal_date, "bad"]];
    return (
      <div className="asset-detail">
        <div className="ad-col">
          <h4>{t("catalogue.versions")}</h4>
          <ol className="ver-chain">{chain.map((x) => (
            <li key={x.version_id} className={x.version_id === r.version_id ? "cur" : ""}>
              <b>v{x.version_number}</b><StatusTag s={x.lifecycle_status} />
              <span className="small muted">{x.effective_date || ""}{x.change_type ? ` · ${enumLabel("change_type", x.change_type)}` : ""}</span></li>))}</ol>
          <h4>{t("catalogue.key_dates")}</h4>
          <div className="date-line">{dates.filter(([, v]) => v).map(([k, v, tone]) => (
            <span key={k} className="date-pt" data-tip={t(`fdef.${k}`)}><span className={`cal-dot ${tone}`} /><span className="small muted">{field(k)}</span><b className="small">{v}</b></span>))}
            {r.review_cycle ? <span className="small muted">{t("catalogue.cycle", { n: String(r.review_cycle) })}</span> : null}</div>
        </div>
        <div className="ad-col">
          <h4>{t("catalogue.governance")}</h4>
          <dl className="kv small">
            <dt>{field("owner_dept")}</dt><dd>{enumLabel("department", r.owner_dept)}</dd>
            <dt>{field("steward_dept")}</dt><dd>{enumLabel("department", r.steward_dept)}</dd>
            <dt>{field("normative_status")}</dt><dd>{enumLabel("normative_status", r.normative_status)}</dd>
            <dt>{field("source_type")}</dt><dd>{enumLabel("source_type", r.source_type)}{r.issuing_body ? ` · ${r.issuing_body}` : ""}</dd>
            <dt>{field("licence_type")}</dt><dd>{enumLabel("licence_type", r.licence_type)}</dd>
            <dt>{field("ai_use_permitted")}</dt><dd>{enumLabel("yes_no_conditional", r.ai_use_permitted)}</dd>
            <dt>{field("region")}</dt><dd>{r.region.map((x) => enumLabel("region", x)).join(t("punct.list_sep"))}</dd>
          </dl>
        </div>
        <div className="ad-col">
          <h4>{t("catalogue.changes")}</h4>
          {history.length === 0 ? <p className="small muted">{t("catalogue.no_changes")}</p> : history.slice(0, 5).map((x) => (
            <button key={x.request_id} className="attn" onClick={() => navigate(`/platform/request?id=${x.request_id}`)}>
              <span className="mtag info">{enumLabel("request_type", x.request_type)}</span><span className="mono small">{x.request_id}</span>
              <span className="small muted">{enumLabel("request_status", x.status)}</span><i className="ti ti-chevron-right" aria-hidden="true" /></button>))}
          {mineOwner(r) && ["EFFECTIVE", "PENDING_EFFECTIVE"].includes(r.lifecycle_status) && !r.open_request && <>
            <h4>{t("catalogue.start_change")}</h4>
            <div className="chip-row">{CHANGE_TYPES.map((k) => <button key={k} className="chip" onClick={() => setChange({ type: k, asset: r.asset_id })}>{enumLabel("request_type", k)}</button>)}</div>
          </>}
          {!vs && <p className="small muted"><i className="ti ti-info-circle" aria-hidden="true" /> {t("catalogue.change_by_owner")}</p>}
        </div>
      </div>
    );
  };
  return (
    <div className="page wide">
      <div className="page-head"><h2>{t("menu.asset_catalogue")}</h2><span className="grow" />
        <input className="input search" placeholder={t("catalogue.search_assets")} value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="input" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">{t("catalogue.all_status")}</option>
          {["EFFECTIVE", "PENDING_EFFECTIVE", "SUPERSEDED", "EXPIRED", "WITHDRAWN"].map((s) => <option key={s} value={s}>{enumLabel("lifecycle_status", s)}</option>)}
        </select>
      </div>
      <div className="list-head"><b>{status ? enumLabel("lifecycle_status", status) : t("request.filter_all")}</b><span className="muted">{shown.length}</span>
        {(status || q) && <button className="link-btn small" onClick={() => { setStatus(""); setQ(""); }}>{t("request.show_all")}</button>}
</div>
      <table className="table cat-table">
        <thead><tr><th className="w-flag" />{th("asset_id", t("catalogue.asset"))}{th("title_en", t("catalogue.title"))}<th>{t("catalogue.version")}</th>
          {th("lifecycle_status", t("catalogue.status"), t("fdef.lifecycle_status"))}{th("effective_date", t("catalogue.effective"), t("fdef.effective_date"))}
          {th("next_review_date", t("catalogue.next_review"), t("fdef.next_review_date"))}
          <th data-tip={t("fdef.classification")}>{t("catalogue.classification")}</th><th>{t("catalogue.ownership")}</th></tr></thead>
        <tbody>
          {shown.map((r) => (
            <Fragment key={r.version_id}>
              <tr className={`clickable ${open === r.version_id ? "on" : ""}`} data-tip={open === r.version_id ? undefined : t("catalogue.row_tip")} onClick={() => setOpen(open === r.version_id ? null : r.version_id)}>
                <td className="w-flag">{r.open_request && ["EFFECTIVE", "PENDING_EFFECTIVE"].includes(r.lifecycle_status) && (
                  <button className="chg-flag" data-tip={t("catalogue.changing_tip", { type: enumLabel("request_type", r.open_request_type || ""), id: r.open_request,
                    stage: enumLabel("workflow_stage", r.open_request_stage || "") })}
                    onClick={(e) => { e.stopPropagation(); navigate(`/platform/request?id=${r.open_request}`); }}><i className="ti ti-progress" aria-hidden="true" /></button>)}</td>
                <td className="mono small">{r.asset_id}</td>
                <td>{title(r)}<div className="small muted">{enumLabel("asset_type", r.asset_type)}</div></td>
                <td className="nowrap">v{r.version_number}</td>
                <td><StatusTag s={r.lifecycle_status} /></td>
                <td className="small nowrap">{r.effective_date || ""}</td>
                <td className={`small nowrap ${r.next_review_date && today && r.next_review_date < today && r.lifecycle_status === "EFFECTIVE" ? "bad-text" : ""}`}>{r.next_review_date || ""}</td>
                <td className="small">{enumLabel("classification", r.classification)}</td>
                <td className="small" data-tip={`${field("owner_dept")}${t("punct.colon")}${enumLabel("department", r.owner_dept)}${t("punct.list_sep")}${field("steward_dept")}${t("punct.colon")}${enumLabel("department", r.steward_dept)}`}>
                  {enumLabel("department", r.owner_dept)}</td>
              </tr>
              {open === r.version_id && <tr className="detail-row"><td colSpan={9}>{detail(r)}</td></tr>}
            </Fragment>
          ))}
        </tbody>
      </table>
      <div className="legend-row small"><span><i className="ti ti-progress accent-text" aria-hidden="true" />{t("catalogue.changing_legend")}</span></div>
      {hidden > 0 && <p className="small muted"><i className="ti ti-lock" aria-hidden="true" />{t("catalogue.outside_access", { n: String(hidden) })}</p>}
      {change && <NewRequest initialType={change.type} initialAsset={change.asset} onClose={() => setChange(null)} onCreated={(id) => navigate(`/platform/request?id=${id}`)} />}
    </div>
  );
}

type TermRow = { term_id: string; name_en: string; name_zh: string | null; definition_en: string; definition_zh: string | null; synonyms: string[];
  region: string[]; source_clause: string | null; standard_term: string | null; status: string; glossary_version: string; last_reviewed: string | null };
type GlossaryMeta = { glossary_version: string; status: string; effective_date: string; owner_dept: string; steward_dept: string; review_cycle: number };

const addMonths = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCMonth(x.getUTCMonth() + n); return x.toISOString().slice(0, 10); };
const TERM_TONE: Record<string, string> = { EFFECTIVE: "ok", DRAFT: "grey", DEPRECATED: "bad" };

/** Glossary under the same lifecycle rules as other assets: a version with status, effective date, owner and steward;
 *  each term with synonyms, its standard term or regional variants, source clause, status, last and next review. */
export function Glossary() {
  const { t, lang, enumLabel, field } = useI18n();
  const navigate = useNavigate();
  const [rows, setRows] = useState<TermRow[]>([]);
  const [meta, setMeta] = useState<GlossaryMeta | null>(null);
  const [today, setToday] = useState("");
  const [q, setQ] = useState("");
  const [region, setRegion] = useState("");
  const [sort, setSort] = useState<"name" | "region" | "status" | "last_reviewed" | "next">("name");
  const [open, setOpen] = useState<string | null>(null);
  const isCjk = (x: string) => /[\u4e00-\u9fff]/.test(x);
  const synOf = (r: TermRow) => r.synonyms.filter((x) => lang === "zh" || !isCjk(x));
  useEffect(() => {
    api<TermRow[]>("/api/platform/glossary").then(setRows);
    api<GlossaryMeta>("/api/platform/glossary/meta").then(setMeta).catch(() => undefined);
    api<{ today: string }>("/api/platform/calendar").then((x) => setToday(x.today)).catch(() => undefined);
  }, []);
  const cycle = meta?.review_cycle || 12;
  const name = (r: { name_en: string; name_zh: string | null }) => (lang === "zh" ? r.name_zh || r.name_en : r.name_en);
  const next = (r: TermRow) => (r.last_reviewed ? addMonths(r.last_reviewed, cycle) : "");
  const byId = new Map(rows.map((r) => [r.term_id, r]));
  const variants = (id: string) => rows.filter((r) => r.standard_term === id);
  const key = (r: TermRow) => sort === "name" ? name(r) : sort === "region" ? r.region.join() : sort === "status" ? r.status
    : sort === "last_reviewed" ? r.last_reviewed || "" : next(r);
  const shown = rows.filter((r) => (!region || r.region.includes(region)) && (!q || `${r.term_id} ${r.name_en} ${r.name_zh || ""} ${r.synonyms.join(" ")} ${r.definition_zh || ""} ${r.definition_en}`
    .toLowerCase().includes(q.toLowerCase()))).sort((x, y) => key(x).localeCompare(key(y)));
  const th = (k: typeof sort, label: string, tip?: string) => (
    <th className="sortable nowrap" data-tip={tip || t("catalogue.sort_tip")} onClick={() => setSort(k)}>{label}{sort === k && <i className="ti ti-arrow-down" aria-hidden="true" />}</th>);
  return (
    <div className="page wide">
      <div className="page-head"><h2>{t("menu.glossary")}</h2>
        {meta && <span className={`mtag ${TERM_TONE[meta.status] || "ok"}`} data-tip={t("glossary.version_tip")}>v{meta.glossary_version} · {enumLabel("term_status", meta.status)}</span>}
        <span className="grow" />
        <select className="input" value={region} onChange={(e) => setRegion(e.target.value)}>
          <option value="">{t("glossary.all_regions")}</option>
          {["ALL", "US", "UK", "HK"].map((x) => <option key={x} value={x}>{enumLabel("region", x)}</option>)}
        </select>
        <input className="input search" placeholder={t("glossary.search")} value={q} onChange={(e) => setQ(e.target.value)} /></div>
      {meta && <div className="gov-strip small">
        <span data-tip={t("fdef.effective_date")}><span className="muted">{field("effective_date")}</span>{meta.effective_date}</span>
        <span><span className="muted">{field("owner_dept")}</span>{enumLabel("department", meta.owner_dept)}</span>
        <span><span className="muted">{field("steward_dept")}</span>{enumLabel("department", meta.steward_dept)}</span>
        <span data-tip={t("glossary.cycle_tip")}><span className="muted">{field("review_cycle")}</span>{cycle}</span>
        <span className="grow" />
        <span className="muted" data-tip={t("glossary.change_tip")}><i className="ti ti-info-circle" aria-hidden="true" /> {t("glossary.change_how")}</span>
      </div>}
      <div className="list-head"><b>{region ? enumLabel("region", region) : t("request.filter_all")}</b><span className="muted">{shown.length}</span>
        {(region || q) && <button className="link-btn small" onClick={() => { setRegion(""); setQ(""); }}>{t("request.show_all")}</button>}</div>
      <table className="table term-table">
        <thead><tr>{th("name", t("glossary.term"))}<th className="nowrap" data-tip={t("fdef.synonyms")}>{field("synonyms")}</th><th>{t("glossary.definition")}</th>{th("region", t("glossary.region"), t("fdef.region"))}
          <th className="nowrap" data-tip={t("glossary.relation_tip")}>{t("glossary.relation")}</th>
          {th("status", t("glossary.status"), t("fdef.status"))}{th("last_reviewed", t("glossary.reviewed"), t("fdef.last_reviewed"))}
          {th("next", t("glossary.next_review"), t("glossary.cycle_tip"))}</tr></thead>
        <tbody>
          {shown.map((r) => {
            const vs = variants(r.term_id);
            const std = r.standard_term ? byId.get(r.standard_term) : null;
            const nx = next(r);
            const syns = synOf(r);
            const isOpen = open === r.term_id;
            return (
              <Fragment key={r.term_id}>
              <tr className={`clickable ${isOpen ? "on" : ""}`} data-tip={isOpen ? undefined : t("glossary.row_tip")} onClick={() => setOpen(isOpen ? null : r.term_id)}>
                <td><b>{name(r)}</b><div className="small muted mono">{r.term_id}</div></td>
                <td className="small">{syns.length ? <div className="syn-row">{syns.map((x) => <span key={x} className="syn">{x}</span>)}</div> : <span className="muted">-</span>}</td>
                <td className="small def-cell">{(lang === "zh" && r.definition_zh) || r.definition_en}</td>
                <td className="small nowrap">{r.region.map((x) => enumLabel("region", x)).join(t("punct.list_sep"))}</td>
                <td className="small nowrap">{std ? <span className="mtag grey">{t("glossary.variant_of")}</span>
                  : <span className="mtag info">{field("standard_term")}</span>}</td>
                <td><span className={`mtag ${TERM_TONE[r.status] || "grey"}`}>{enumLabel("term_status", r.status)}</span></td>
                <td className="small nowrap">{r.last_reviewed || ""}</td>
                <td className={`small nowrap ${nx && today && nx < today ? "bad-text" : ""}`}>{nx}</td>
              </tr>
              {isOpen && <tr className="detail-row"><td colSpan={8}><div className="asset-detail term-detail">
                <div><div className="muted small">{t("glossary.definition")}</div>
                  {lang === "zh" && r.definition_zh && <p className="small">{r.definition_zh}</p>}<p className={`small ${lang === "zh" ? "muted" : ""}`}>{r.definition_en}</p></div>
                <div><dl className="kv small">
                  <dt>{field("name_en")}</dt><dd>{r.name_en}</dd>
                  <dt>{field("synonyms")}</dt><dd>{synOf(r).length ? synOf(r).join(t("punct.list_sep")) : "-"}</dd>
                  <dt>{t("glossary.relation")}</dt><dd>{std ? <button className="link-btn" onClick={() => setOpen(std.term_id)}>{t("glossary.variant_of")} {name(std)}</button>
                    : vs.length ? <span>{t("glossary.variants")}{t("punct.colon")}{vs.map((v, i) => <Fragment key={v.term_id}>{i > 0 && t("punct.list_sep")}<button className="link-btn" onClick={() => setOpen(v.term_id)}>{name(v)}</button></Fragment>)}</span>
                      : field("standard_term")}</dd>
                  <dt>{field("source_clause")}</dt><dd>{r.source_clause ? <button className="link-btn mono" onClick={() => navigate(`/platform/asset_catalogue?q=${r.source_clause!.split("@")[0]}`)}>{r.source_clause.replace("#", " §")}</button> : "-"}</dd>
                </dl></div>
                <div><dl className="kv small">
                  <dt>{field("glossary_version")}</dt><dd>v{r.glossary_version}</dd>
                  <dt>{field("last_reviewed")}</dt><dd>{r.last_reviewed || "-"}</dd>
                  <dt>{t("glossary.next_review")}</dt><dd>{nx || "-"}</dd>
                </dl>
                  <button className="chip" onClick={() => navigate(`/platform/knowledge_graph?focus=${r.term_id}`)}><i className="ti ti-share" aria-hidden="true" />{t("glossary.view_graph")}</button></div>
              </div></td></tr>}
              </Fragment>);
          })}
        </tbody>
      </table>
    </div>
  );
}

const VIEW_ICON: Record<string, string> = { browse: "chart-dots-3", ontology: "hierarchy-2", relations: "arrows-left-right" };

type GraphSummary = { ontology_version: string; entities: number; relations: number; curated: number; built_at: string | null; reviewed: string | null;
  classes: { code: string; zh: string; desc: string; desc_zh: string | null; fibo: string | null; layer: string; n: number }[];
  relationships: { code: string; zh: string; from: string; to: string; origin: string; n: number }[] };

/** Knowledge graph for knowledge management: the ontology (classes and relationship types, versioned and owned), the entities
 *  and relationships built from it, and the browser of any term's neighbourhood in 2D with a full-screen 3D view. */
export function KnowledgeGraph() {
  const { t, lang, enumLabel } = useI18n();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const view = params.get("view") || "browse";
  const [terms, setTerms] = useState<TermRow[]>([]);
  const [sum, setSum] = useState<GraphSummary | null>(null);
  const [q, setQ] = useState("");
  const focusId = params.get("focus") || "BENEFICIAL_OWNER";
  const setFocus = (id: string) => setParams({ view: "browse", focus: id.replace(/^TERM:/, "") }, { replace: true });
  useEffect(() => {
    api<TermRow[]>("/api/platform/glossary").then(setTerms);
    api<GraphSummary>("/api/platform/graph/summary").then(setSum).catch(() => undefined);
  }, []);
  const name = (r: TermRow) => (lang === "zh" ? r.name_zh || r.name_en : r.name_en);
  const list = terms.filter((r) => !q || `${r.term_id} ${r.name_en} ${r.name_zh || ""} ${r.synonyms.join(" ")}`.toLowerCase().includes(q.toLowerCase()));
  const label = (c: { code: string; zh: string }) => (lang === "zh" ? c.zh : c.code.replace(/(?<!^)(?=[A-Z])/g, " "));
  const relLabel = (c: { code: string; zh: string }) => (lang === "zh" ? c.zh : c.code.replace(/_/g, " ").toLowerCase());
  const clsZh = (code: string) => { const c = sum?.classes.find((x) => x.code === code); return c ? label(c) : code; };
  const stats: [string, number | string, string][] = sum ? [
    ["graph.st_classes", sum.classes.length, "ontology"], ["graph.st_relationships", sum.relationships.length, "relations"],
    ["graph.st_entities", sum.entities, "browse"], ["graph.st_relations", sum.relations, "relations"], ["graph.st_curated", sum.curated, "relations"]] : [];
  const tabs = ["browse", "ontology", "relations"];
  return (
    <div className="page wide">
      <div className="page-head"><h2>{t("menu.knowledge_graph")}</h2>
        {sum && <span className="mtag ok" data-tip={t("graph.ontology_tip")}>{t("graph.ontology_v", { v: sum.ontology_version })} · {enumLabel("lifecycle_status", "EFFECTIVE")}</span>}
        <span className="grow" />
      </div>
      {sum && <div className="gov-strip small">
        <span><span className="muted">{t("graph.owner")}</span>{enumLabel("department", "RC_KM")}</span>
        <span data-tip={t("graph.built_tip")}><span className="muted">{t("graph.built")}</span>{sum.built_at ? sum.built_at.slice(0, 10) : "—"}</span>
        <span data-tip={t("graph.reviewed_tip")}><span className="muted">{t("graph.reviewed")}</span>{sum.reviewed || "—"}</span>
      </div>}
      {sum && <div className="kpi-row">{stats.map(([k, n, go]) => (
        <button key={k} className="kpi link" data-tip={t(`${k}_def`)} onClick={() => setParams({ view: go, focus: focusId }, { replace: true })}>
          <span className="small muted">{t(k)}</span><b>{typeof n === "number" ? n.toLocaleString() : n}</b></button>))}</div>}
      <div className="view-switch">{tabs.map((x) => <button key={x} className={view === x ? "on" : ""} data-tip={t(`graph.tab_${x}_tip`)}
        onClick={() => setParams({ view: x, focus: focusId }, { replace: true })}><i className={`ti ti-${VIEW_ICON[x]}`} aria-hidden="true" />{t(`graph.tab_${x}`)}</button>)}</div>

      {view === "browse" && (
        <div className="graph-browse">
          <aside className="term-list">
            <input className="input" placeholder={t("glossary.search")} value={q} onChange={(e) => setQ(e.target.value)} />
            <div className="tl-items">{list.map((r) => (
              <button key={r.term_id} className={`tl-item ${focusId === r.term_id ? "on" : ""}`} onClick={() => setFocus(r.term_id)}>
                <span>{name(r)}</span><span className="small muted mono">{r.term_id}</span></button>))}</div>
          </aside>
          <div className="graph-main">
            <GraphView focus={`TERM:${focusId}`} onFocus={setFocus} inAnswer={new Set()}
              onClause={(c) => navigate(`/platform/asset_catalogue?q=${encodeURIComponent(c.version_id.split("@")[0])}`)} />
          </div>
        </div>)}

      {view === "ontology" && sum && ["KNOWLEDGE", "DOMAIN"].map((layer) => (
        <section key={layer} className="onto-sec">
          <h3 data-tip={t(`graph.layer_${layer.toLowerCase()}_tip`)}>{t(`graph.layer_${layer.toLowerCase()}`)}</h3>
          <table className="table">
            <thead><tr><th>{t("graph.class")}</th><th>{t("graph.desc")}</th><th data-tip={t("graph.fibo_tip")}>{t("graph.fibo")}</th><th className="num">{t("graph.st_entities")}</th></tr></thead>
            <tbody>{sum.classes.filter((c) => c.layer === layer).map((c) => (
              <tr key={c.code}><td><b>{label(c)}</b><div className="small muted mono">{c.code}</div></td>
                <td className="small">{(lang === "zh" && c.desc_zh) || c.desc}</td>
                <td className="small mono muted">{c.fibo || "—"}</td><td className="num">{c.n}</td></tr>))}</tbody>
          </table>
        </section>))}

      {view === "relations" && sum && (
        <table className="table">
          <thead><tr><th>{t("graph.relationship")}</th><th>{t("graph.from_to")}</th><th data-tip={t("graph.origin_tip")}>{t("graph.origin")}</th><th className="num">{t("graph.st_relations")}</th></tr></thead>
          <tbody>{sum.relationships.map((r) => (
            <tr key={r.code}><td><b>{relLabel(r)}</b><div className="small muted mono">{r.code}</div></td>
              <td className="small">{clsZh(r.from)} <i className="ti ti-arrow-right muted" aria-hidden="true" /> {clsZh(r.to)}</td>
              <td><span className={`mtag ${r.origin === "CURATED" ? "ok" : "grey"}`} data-tip={t(`graph.origin_${r.origin.toLowerCase()}_tip`)}>{t(`graph.origin_${r.origin.toLowerCase()}`)}</span></td>
              <td className="num">{r.n}</td></tr>))}</tbody>
        </table>)}
    </div>
  );
}

type StdField = { code: string; type: string; enum?: string | null; filled_by: string; required: boolean; filterable?: boolean; reserved?: boolean; fixed?: string; note?: string;
  extension?: boolean; label_en?: string | null; label_zh?: string | null; status?: string };

const LAYERS = ["asset", "asset_version", "clause", "chunk"];

/** The metadata standard by layer (asset > version > clause > passage, plus the glossary): each field with its definition
 *  on hover, type, values, who fills it, where it is filled, whether it is required and whether retrieval can filter by it. */
export function MetadataStandard({ party }: { party: string }) {
  const { t, field, enumLabel, enumValues, lang } = useI18n();
  const navigate = useNavigate();
  const [newField, setNewField] = useState(false);
  const [who, setWho] = useState(party);
  const [std, setStd] = useState<{ standard_version: string; status: string; entities: Record<string, StdField[]> } | null>(null);
  const [entity, setEntity] = useState("asset_version");
  useEffect(() => { api<typeof std>("/api/platform/metadata-standard").then(setStd); }, []);
  if (!std) return <div className="page" />;
  const rows = std.entities[entity].filter((f) => f.code !== "ext");
  const where = (f: StdField): string => {
    if (f.reserved) return t("standard.where_reserved");
    if (f.filled_by === "SYS") return t("standard.where_system");
    if (entity === "term") return t("standard.where_glossary");
    if (f.filled_by === "KM") return t("standard.where_cataloguing");
    if (f.filled_by === "TT") return t("standard.where_ingestion");
    const types = f.extension ? [enumLabel("request_type", "EXTENSION")] : Object.entries(VS_FIELDS)
      .filter(([, cs]) => cs.includes(f.code) || (f.code === "revision_table" && cs.includes("change_type"))).map(([k]) => enumLabel("request_type", k));
    return t("standard.where_request", { types: types.join(t("punct.list_sep")) });
  };
  const tab = (e: string) => (
    <button key={e} className={`tab ${entity === e ? "active" : ""}`} data-tip={t(`entity.${e}_tip`)} onClick={() => setEntity(e)}>
      {t(`entity.${e}`)}<span className="tab-n">{std.entities[e].filter((f) => f.code !== "ext").length}</span></button>
  );
  return (
    <div className="page wide">
      <div className="page-head"><h2>{t("menu.metadata_standard")}</h2>
        <span className="mtag ok" data-tip={t("standard.status_tip")}>v{std.standard_version} · {enumLabel("lifecycle_status", std.status)}</span><span className="grow" />
        {party === "VS" && <button className="chip" onClick={() => setNewField(true)}><i className="ti ti-plus" aria-hidden="true" />{t("field.request_new")}</button>}</div>
      {newField && <NewRequest initialType="FIELD_CHANGE" onClose={() => setNewField(false)} onCreated={(id) => navigate(`/platform/request?id=${id}`)} />}
      <div className="tabs layers">
        <span className="layer-chain" data-tip={t("standard.layers_tip")}>
          {LAYERS.map((e, i) => <span key={e} className="layer">{i > 0 && <i className="ti ti-chevron-right muted" aria-hidden="true" />}{tab(e)}</span>)}
        </span>
        <span className="layer-sep" />
        {Object.keys(std.entities).filter((e) => !LAYERS.includes(e)).map(tab)}
      </div>
      <div className="filter-row small"><span className="muted">{t("standard.filled_by")}</span>
        <div className="seg">{["ALL", "VS", "KM", "TT", "SYS"].map((p) => (
          <button key={p} className={who === p ? "on" : ""} onClick={() => setWho(p)}>
            {p === "ALL" ? t("standard.all") : enumLabel("party", p)} {p === "ALL" ? rows.length : rows.filter((f) => f.filled_by === p).length}
            {p === party && <span className="mtag info own">{t("panel.mine")}</span>}</button>))}</div></div>
      <table className="table std-table">
        <thead><tr><th>{t("standard.field")}</th><th className="nowrap">{t("standard.type")}</th><th>{t("standard.values")}</th>
          <th className="nowrap">{t("standard.filled_by")}</th><th className="nowrap" data-tip={t("standard.where_tip")}>{t("standard.where")}</th>
          <th className="nowrap center" data-tip={t("standard.required_tip")}>{t("standard.required")}</th>
          <th className="nowrap center" data-tip={t("standard.filterable_tip")}>{t("standard.filterable")}</th></tr></thead>
        <tbody>
          {rows.filter((f) => who === "ALL" || f.filled_by === who).map((f) => (
            <tr key={f.code} className={f.reserved ? "muted" : ""}>
              <td data-tip={f.extension ? undefined : t(`fdef.${f.code}`)}><b>{f.extension ? (lang === "zh" && f.label_zh) || f.label_en || f.code : field(f.code)}</b>
                {f.extension && <span className="mtag info own">{t("extension.badge")}</span>}
                {f.extension && f.status !== "ACTIVE" && <span className="mtag warn own">{enumLabel("field_status", f.status || "")}</span>}
                <div className="small muted mono">{f.code}</div></td>
              <td className="small nowrap">{t(`type.${f.type}`)}</td>
              <td className="small">{f.fixed ? t("standard.fixed", { v: enumLabel(f.enum || "yes_no", f.fixed) })
                : f.enum ? enumValues(f.enum).map((v) => enumLabel(f.enum!, v)).join(t("punct.list_sep")) : ""}</td>
              <td className="small nowrap">{enumLabel("party", f.filled_by)}</td>
              <td className="small">{where(f)}</td>
              <td className="center">{f.required && !f.reserved ? <span className="mtag bad req-tag">{t("standard.required_tag")}</span> : ""}</td>
              <td className="center">{f.filterable ? <i className="ti ti-filter accent-text" aria-hidden="true" data-tip={t("standard.filterable_tip")} /> : f.reserved ? <span className="small">{t("standard.reserved")}</span> : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type Consult = { consultation_id: string; type: string; status: string; created_by: string; question: string;
  related: { text?: string }; reply: string | null; created_at: string };

/** Consultations handled by my department: policy queries for a value stream, term and graph feedback for Knowledge Management. */
export function PolicyQueries({ title = "menu.policy_queries" }: { title?: string }) {
  const { t, enumLabel, accountName } = useI18n();
  const [rows, setRows] = useState<Consult[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [reply, setReply] = useState("");
  const [err, setErr] = useState("");
  const load = () => api<Consult[]>("/api/platform/consultations").then(setRows);
  useEffect(() => { load(); }, []);
  const send = (id: string) => api(`/api/platform/consultations/${id}/reply`, { method: "POST", body: JSON.stringify({ reply }) })
    .then(() => { setReply(""); setOpen(null); load(); }).catch((e: ApiError) => setErr(t(e.code)));
  const waiting = rows.filter((r) => r.status === "SUBMITTED").length;
  return (
    <div className="page">
      <div className="page-head"><h2>{t(title)}</h2></div>
      <div className="kpi-row"><div className="kpi info"><span className="small muted">{t("queries.waiting")}</span><b>{waiting}</b></div>
        <div className="kpi ok"><span className="small muted">{t("queries.answered")}</span><b>{rows.length - waiting}</b></div></div>
      {rows.length === 0 && <p className="muted">{t("request.none")}</p>}
      {rows.map((r) => (
        <div key={r.consultation_id} className="query-card">
          <div className="req-title"><span className="mtag info">{enumLabel("consultation_type", r.type)}</span>{r.question}
            <span className={`mtag ${r.status === "SUBMITTED" ? "info" : "ok"}`}>{enumLabel("consultation_status", r.status)}</span></div>
          <div className="id-row small muted"><span>{r.consultation_id}</span><span>{accountName(r.created_by)}</span><span>{r.created_at.slice(0, 10)}</span></div>
          {r.related?.text && <p className="small muted">{t("consult.related")}{t("punct.colon")}{r.related.text}</p>}
          {r.reply && <div className="reply"><b className="small">{t("queries.reply")}</b><p>{r.reply}</p></div>}
          {r.status === "SUBMITTED" && (open === r.consultation_id ? (
            <div className="why-box column">
              <textarea className="input" rows={3} autoFocus placeholder={t("queries.reply_placeholder")} value={reply} onChange={(e) => setReply(e.target.value)} />
              <div className="row-end"><button className="chip" onClick={() => setOpen(null)}>{t("button.cancel")}</button>
                <button className="chip primary" disabled={!reply.trim()} onClick={() => send(r.consultation_id)}>{t("queries.send_reply")}</button></div>
            </div>
          ) : <button className="chip" onClick={() => setOpen(r.consultation_id)}>{t("queries.answer")}</button>)}
        </div>
      ))}
      {err && <p className="error small">{err}</p>}
    </div>
  );
}
