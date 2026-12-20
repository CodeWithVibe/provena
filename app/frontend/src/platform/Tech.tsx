// Tech team pages: parsing and chunking checks against the original, index build, test environment, release records,
// retrieval quality, system status, models and tools, field configuration. Component and model names are always data
// (configuration or records), never fixed in the page, so replacing a model changes what is shown.
import { Fragment, ReactNode, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, Me } from "../api";
import { useI18n } from "../i18n";
import { PdfView } from "../assistant/PdfView";
import { ExportReport } from "./Report";
import { Bar, Card } from "./Ops";
import { StatusTag } from "./Views";
import { askConfirm, WaitBar } from "../shared/Shell";

type Ver = { version_id: string; asset_id: string; title_en: string; title_zh: string | null; lifecycle_status: string; page_count: number | null;
  file_format: string | null; machine_readability: string | null; extraction_quality: string | null; ingestion_status: string; index_status: string;
  embedding_model: string | null; chunks: number; embedded: number; pages_with_text: number; no_clause: number; avg_len: number; min_len: number;
  max_len: number; short: number; long: number; clauses: number; revision_clauses: number; revision_found: number; empty_pages: number; issues: string[] };
type Chunk = { chunk_id: string; clause_no: string | null; page: number; text: string; len: number; embedded: boolean };
type Verdict = "PASS" | "REVIEW" | "FAIL";
type Check = { verdict: Verdict; why: string[] };

const SHORT = 80, LONG = 1500;
const TONE: Record<Verdict, string> = { PASS: "ok", REVIEW: "warn", FAIL: "bad" };
const internal = (v: { asset_id: string }) => v.asset_id.startsWith("INT-");

function useVersions() {
  const [rows, setRows] = useState<Ver[]>([]);
  const load = () => api<Ver[]>("/api/platform/tech/versions").then(setRows);
  useEffect(() => { load(); }, []);
  return [rows, load] as const;
}

/** Name of the component active in a slot of Models and tools. */
function useActive() {
  const [m, setM] = useState<Record<string, string>>({});
  useEffect(() => { api<Model[]>("/api/platform/tech/models").then((rows) => setM(Object.fromEntries(rows.filter((r) => r.active).map((r) => [r.slot, r.name])))); }, []);
  return m;
}

function Title({ v }: { v: { title_en: string; title_zh: string | null; version_id: string } }) {
  const { lang } = useI18n();
  return <>{(lang === "zh" && v.title_zh) || v.title_en}<div className="small muted mono">{v.version_id}</div></>;
}

function Head({ title, tip, children }: { title: string; tip?: string; children?: ReactNode }) {
  return <div className="page-head"><h2>{title}</h2>{tip && <i className="ti ti-info-circle muted head-tip" data-tip={tip} aria-hidden="true" />}
    <span className="grow" />{children}</div>;
}

/** Figures with a definition on hover; with onPick they also filter the list below. */
type KpiItem = { key: string; label: string; value: ReactNode; tip: string; tone?: string; sub?: string };
function Kpis({ items, on, pick }: { items: KpiItem[]; on?: string; pick?: (k: string) => void }) {
  return <div className="kpi-row">{items.map((k) => pick
    ? <button key={k.key} className={`kpi link ${k.tone || ""} ${on === k.key ? "selected" : ""}`} data-tip={k.tip} onClick={() => pick(on === k.key ? "" : k.key)}>
        <span className="small muted">{k.label}</span><b>{k.value}</b>{k.sub && <span className="small muted">{k.sub}</span>}</button>
    : <div key={k.key} className={`kpi ${k.tone || ""}`} data-tip={k.tip}><span className="small muted">{k.label}</span><b>{k.value}</b>
        {k.sub && <span className="small muted">{k.sub}</span>}</div>)}</div>;
}

function VerdictTag({ c }: { c: Check }) {
  const { t } = useI18n();
  return <span className={`mtag ${TONE[c.verdict]}`} data-tip={c.why.length ? c.why.map((w) => t(w)).join(t("punct.list_sep")) : t("tech.v_pass_tip")}>{t(`tech.v_${c.verdict}`)}</span>;
}

function Legend({ items }: { items: [Verdict, string][] }) {
  const { t } = useI18n();
  return <div className="legend-row small">{items.map(([v, k]) => <span key={v}><span className={`mtag ${TONE[v]}`}>{t(`tech.v_${v}`)}</span>{t(k)}</span>)}</div>;
}

function useSort<T>(init: string, get: (r: T, k: string) => string | number) {
  const { t } = useI18n();
  const [k, setK] = useState(init);
  const [desc, setDesc] = useState(false);
  const th = (key: string, label: string, tip?: string, cls = "") => (
    <th className={`sortable nowrap ${cls}`} data-tip={tip || t("catalogue.sort_tip")} onClick={() => { setDesc(key === k ? !desc : false); setK(key); }}>
      {label}{k === key && <i className={`ti ti-arrow-${desc ? "up" : "down"}`} aria-hidden="true" />}</th>);
  const sort = (rows: T[]) => [...rows].sort((a, b) => { const x = get(a, k), y = get(b, k);
    const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y)); return desc ? -c : c; });
  return { th, sort };
}

const RANK: Record<Verdict, number> = { FAIL: 0, REVIEW: 1, PASS: 2 };
const worst = (why: [Verdict, string][]): Check => {
  const v = why.reduce<Verdict>((a, [x]) => (RANK[x] < RANK[a] ? x : a), "PASS");
  return { verdict: v, why: why.filter(([x]) => x === v).map(([, w]) => w) };
};

function parseCheck(r: Ver): Check {
  const why: [Verdict, string][] = [];
  if (r.revision_found < r.revision_clauses) why.push(["FAIL", "tech.why_revision"]);
  if (r.extraction_quality === "LOW") why.push(["FAIL", "tech.why_low"]);
  if (internal(r) && !r.clauses) why.push(["FAIL", "tech.why_no_clauses"]);
  if (r.empty_pages) why.push(["REVIEW", "tech.why_empty"]);
  if (r.extraction_quality === "MEDIUM") why.push(["REVIEW", "tech.why_medium"]);
  return worst(why);
}

function chunkCheck(r: Ver): Check {
  const why: [Verdict, string][] = [];
  if (r.long) why.push(["FAIL", "tech.why_long"]);
  if (r.short) why.push(["REVIEW", "tech.why_short"]);
  if (internal(r) && r.no_clause) why.push(["REVIEW", "tech.why_no_clause"]);
  return worst(why);
}

/** Original page beside the text parsed from it: the check a reviewer makes before handing a version on. */
function SourceCompare({ v, mode }: { v: Ver; mode: "parse" | "chunk" }) {
  const { t } = useI18n();
  const [rows, setRows] = useState<Chunk[] | null>(null);
  const [page, setPage] = useState(1);
  const [flagged, setFlagged] = useState(mode === "chunk");
  const bad = (c: Chunk) => c.len < SHORT || c.len > LONG || (internal(v) && !c.clause_no);
  useEffect(() => {
    api<Chunk[]>(`/api/platform/tech/versions/${encodeURIComponent(v.version_id)}/chunks`).then((cs) => {
      setRows(cs);
      const withText = new Set(cs.map((c) => c.page));
      const empty = Array.from({ length: v.page_count || 0 }, (_, i) => i + 1).filter((p) => !withText.has(p));
      const first = mode === "parse" ? empty[0] : cs.find(bad)?.page;
      setPage(first || cs[0]?.page || 1);
    });
  }, [v.version_id]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (!rows) return <p className="small muted pad">{t("source.loading")}</p>;
  const pages = v.page_count || Math.max(1, ...rows.map((c) => c.page));
  const withText = new Set(rows.map((c) => c.page));
  const marks = mode === "parse" ? Array.from({ length: pages }, (_, i) => i + 1).filter((p) => !withText.has(p))
    : [...new Set(rows.filter(bad).map((c) => c.page))];
  const onPage = rows.filter((c) => c.page === page && (!flagged || bad(c)));
  return (
    <div className="src-compare">
      <div className="src-bar small">
        <button className="icon-btn" disabled={page <= 1} data-tip={t("source.prev_page")} onClick={() => setPage(page - 1)}><i className="ti ti-chevron-left" aria-hidden="true" /></button>
        <span>{t("tech.page_of", { p: String(page), n: String(pages) })}</span>
        <button className="icon-btn" disabled={page >= pages} data-tip={t("source.next_page")} onClick={() => setPage(page + 1)}><i className="ti ti-chevron-right" aria-hidden="true" /></button>
        {marks.length > 0 && <span className="src-marks"><span className="muted" data-tip={t(mode === "parse" ? "tech.marks_empty_tip" : "tech.marks_flag_tip")}>
          {t(mode === "parse" ? "tech.marks_empty" : "tech.marks_flag")}</span>
          {marks.slice(0, 12).map((p) => <button key={p} className={`chip small ${p === page ? "on" : ""}`} onClick={() => setPage(p)}>{p}</button>)}
          {marks.length > 12 && <span className="muted">+{marks.length - 12}</span>}</span>}
        <span className="grow" />
        {mode === "chunk" && <label className="small"><input type="checkbox" checked={flagged} onChange={(e) => setFlagged(e.target.checked)} /> {t("tech.only_flagged")}</label>}
      </div>
      <div className="src-cols">
        <div><div className="small muted src-label">{t("tech.original")}</div><PdfView versionId={v.version_id} rects={null} page={page} width={400} /></div>
        <div><div className="small muted src-label">{t("tech.parsed", { n: String(onPage.length) })}</div>
          {onPage.length === 0 && <p className="small bad-text">{withText.has(page) ? t("tech.none_flagged") : t("tech.page_empty")}</p>}
          {onPage.map((c) => (
            <div key={c.chunk_id} className="chunk-row">
              <div className="small muted">{c.clause_no ? t("tech.clause_n", { n: c.clause_no }) : <span className={internal(v) ? "warn-text" : ""}>{t("tech.no_clause")}</span>}
                {t("punct.list_sep")}<span className={c.len < SHORT || c.len > LONG ? "bad-text" : ""}>{t("tech.chars", { n: String(c.len) })}</span>
                {!c.embedded && <span className="mtag bad">{t("tech.not_embedded")}</span>}</div>
              <div className="small chunk-text">{c.text}</div>
            </div>))}
        </div>
      </div>
    </div>
  );
}

export function ParsingCheck() {
  const { t, enumLabel, field } = useI18n();
  const [rows] = useVersions();
  const [open, setOpen] = useState<string | null>(null);
  const [on, setOn] = useState("");
  const checked = rows.map((r) => ({ r, c: parseCheck(r) }));
  const n = (v: Verdict) => checked.filter((x) => x.c.verdict === v).length;
  const { th, sort } = useSort<{ r: Ver; c: Check }>("verdict", ({ r, c }, k) => k === "verdict" ? RANK[c.verdict] : k === "title" ? r.version_id
    : k === "pages" ? r.page_count || 0 : k === "empty" ? r.empty_pages : k === "clauses" ? r.clauses : k === "quality" ? r.extraction_quality || "" : r.machine_readability || "");
  const shown = sort(checked.filter((x) => !on || x.c.verdict === on));
  return (
    <div className="page wide">
      <Head title={t("menu.parsing_check")} tip={t("tech.parsing_tip")}>
        <span className="mtag grey" data-tip={t("tech.pages_tip")}>{t("tech.pages_total", { n: rows.reduce((a, r) => a + (r.page_count || 0), 0).toLocaleString() })}</span></Head>
      <Kpis on={on} pick={setOn} items={(["PASS", "REVIEW", "FAIL"] as Verdict[]).map((v) => ({ key: v, label: t(`tech.v_${v}`), value: n(v),
        tip: t(`tech.parse_${v}_def`), tone: n(v) ? TONE[v] : "zero" }))} />
      <table className="table tech-table">
        <thead><tr>{th("title", t("ops.source_col"))}{th("format", field("machine_readability"), t("fdef.machine_readability"))}
          {th("pages", t("tech.pages"), t("tech.pages_col_tip"), "center")}{th("empty", t("tech.empty_pages"), t("tech.empty_tip"), "center")}
          {th("clauses", t("tech.clauses"), t("tech.clauses_tip"), "center")}
          <th className="nowrap center" data-tip={t("tech.revision_tip")}>{t("tech.revision_found")}</th>
          {th("quality", field("extraction_quality"), t("fdef.extraction_quality"))}{th("verdict", t("tech.result"), t("tech.result_tip"))}</tr></thead>
        <tbody>
          {shown.map(({ r, c }) => (
            <Fragment key={r.version_id}>
              <tr className={`clickable ${open === r.version_id ? "on" : ""}`} data-tip={open === r.version_id ? undefined : t("tech.row_compare_tip")}
                onClick={() => setOpen(open === r.version_id ? null : r.version_id)}>
                <td><Title v={r} /></td>
                <td className="small nowrap">{r.machine_readability ? enumLabel("machine_readability", r.machine_readability) : "—"}</td>
                <td className="center">{r.page_count ?? "—"}</td>
                <td className={`center ${r.empty_pages ? "warn-text" : ""}`}>{r.empty_pages}</td>
                <td className={`center ${internal(r) && !r.clauses ? "bad-text" : ""}`} data-tip={!internal(r) && !r.clauses ? t("tech.ext_by_page") : undefined}>{r.clauses || (internal(r) ? 0 : "—")}</td>
                <td className={`center ${r.revision_found < r.revision_clauses ? "bad-text" : ""}`}>{r.revision_clauses ? `${r.revision_found} / ${r.revision_clauses}` : "—"}</td>
                <td className="small">{r.extraction_quality ? enumLabel("extraction_quality", r.extraction_quality) : "—"}</td>
                <td><VerdictTag c={c} /></td>
              </tr>
              {open === r.version_id && <tr className="detail-row"><td colSpan={8}><SourceCompare v={r} mode="parse" /></td></tr>}
            </Fragment>
          ))}
        </tbody>
      </table>
      <Legend items={[["PASS", "tech.parse_PASS_def"], ["REVIEW", "tech.parse_REVIEW_def"], ["FAIL", "tech.parse_FAIL_def"]]} />
    </div>
  );
}

export function ChunkingCheck() {
  const { t } = useI18n();
  const [rows] = useVersions();
  const [h, setH] = useState<{ edges: number[]; counts: number[]; total: number } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [on, setOn] = useState("");
  useEffect(() => { api<typeof h>("/api/platform/tech/length-histogram").then(setH); }, []);
  const checked = rows.filter((r) => r.chunks).map((r) => ({ r, c: chunkCheck(r) }));
  const sum = (f: (r: Ver) => number) => checked.reduce((a, x) => a + f(x.r), 0);
  const total = sum((r) => r.chunks);
  const filters: Record<string, (r: Ver, c: Check) => boolean> = { REVIEW: (_, c) => c.verdict === "REVIEW", FAIL: (_, c) => c.verdict === "FAIL",
    short: (r) => r.short > 0, long: (r) => r.long > 0, no_clause: (r) => internal(r) && r.no_clause > 0 };
  const { th, sort } = useSort<{ r: Ver; c: Check }>("verdict", ({ r, c }, k) => k === "verdict" ? RANK[c.verdict] : k === "title" ? r.version_id
    : (r as unknown as Record<string, number>)[k] ?? 0);
  const shown = sort(checked.filter((x) => !on || filters[on](x.r, x.c)));
  const intNoClause = checked.filter((x) => internal(x.r)).reduce((a, x) => a + x.r.no_clause, 0);
  const maxH = h ? Math.max(...h.counts) : 1;
  return (
    <div className="page wide">
      <Head title={t("menu.chunking_check")} tip={t("tech.chunking_tip")}>
        <span className="mtag grey" data-tip={t("tech.bounds_tip")}>{t("tech.bounds", { s: String(SHORT), l: String(LONG) })}</span></Head>
      <Kpis on={on} pick={setOn} items={[
        { key: "", label: t("tech.chunks"), value: total.toLocaleString(), tip: t("tech.chunks_tip"), sub: t("tech.avg_len_sub", { n: String(Math.round(sum((r) => r.avg_len * r.chunks) / Math.max(1, total))) }) },
        { key: "short", label: t("tech.too_short"), value: sum((r) => r.short), tip: t("tech.short_tip"), tone: sum((r) => r.short) ? "warn" : "zero" },
        { key: "long", label: t("tech.too_long"), value: sum((r) => r.long), tip: t("tech.long_tip"), tone: sum((r) => r.long) ? "bad" : "zero" },
        { key: "no_clause", label: t("tech.no_clause_int"), value: intNoClause, tip: t("tech.no_clause_tip"), tone: intNoClause ? "warn" : "zero" },
        { key: "FAIL", label: t("tech.v_FAIL"), value: checked.filter((x) => x.c.verdict === "FAIL").length, tip: t("tech.chunk_FAIL_def"),
          tone: checked.some((x) => x.c.verdict === "FAIL") ? "bad" : "zero" }]} />
      {h && <div className="len-strip" data-tip={t("tech.dist_tip")}>
        <span className="small muted len-label">{t("tech.length_dist")}</span>
        {h.counts.map((n, i) => { const out = h.edges[i] < SHORT || h.edges[i] >= LONG;
          return <div key={i} className="len-col" data-tip={t("tech.dist_bin", { r: i < h.edges.length - 1 ? `${h.edges[i]}–${h.edges[i + 1]}` : `≥ ${h.edges[i]}`, n: n.toLocaleString() })}>
            <i className={out ? "bad" : ""} style={{ height: `${Math.max(3, (100 * n) / maxH)}%` }} />
            <span className="small muted">{i < h.edges.length - 1 ? h.edges[i] : `${h.edges[i]}+`}</span></div>; })}
      </div>}
      <table className="table tech-table">
        <thead><tr>{th("title", t("ops.source_col"))}{th("chunks", t("tech.chunks"), t("tech.chunks_tip"), "center")}
          {th("avg_len", t("tech.avg_len"), t("tech.avg_len_tip"), "center")}{th("min_len", t("tech.min_len"), undefined, "center")}{th("max_len", t("tech.max_len"), undefined, "center")}
          {th("short", t("tech.too_short"), t("tech.short_tip"), "center")}{th("long", t("tech.too_long"), t("tech.long_tip"), "center")}
          {th("no_clause", t("tech.no_clause"), t("tech.no_clause_col_tip"), "center")}{th("verdict", t("tech.result"), t("tech.result_tip"))}</tr></thead>
        <tbody>{shown.map(({ r, c }) => (
          <Fragment key={r.version_id}>
            <tr className={`clickable ${open === r.version_id ? "on" : ""}`} data-tip={open === r.version_id ? undefined : t("tech.row_compare_tip")}
              onClick={() => setOpen(open === r.version_id ? null : r.version_id)}>
              <td><Title v={r} /></td><td className="center">{r.chunks}</td><td className="center">{r.avg_len}</td>
              <td className={`center ${r.min_len < SHORT ? "warn-text" : ""}`}>{r.min_len}</td><td className={`center ${r.max_len > LONG ? "bad-text" : ""}`}>{r.max_len}</td>
              <td className={`center ${r.short ? "warn-text" : ""}`}>{r.short}</td><td className={`center ${r.long ? "bad-text" : ""}`}>{r.long}</td>
              <td className={`center ${internal(r) && r.no_clause ? "warn-text" : "muted"}`} data-tip={internal(r) ? undefined : t("tech.ext_by_page")}>{r.no_clause}</td>
              <td><VerdictTag c={c} /></td></tr>
            {open === r.version_id && <tr className="detail-row"><td colSpan={9}><SourceCompare v={r} mode="chunk" /></td></tr>}
          </Fragment>))}</tbody>
      </table>
      <Legend items={[["PASS", "tech.chunk_PASS_def"], ["REVIEW", "tech.chunk_REVIEW_def"], ["FAIL", "tech.chunk_FAIL_def"]]} />
    </div>
  );
}

export function IndexBuild({ me }: { me: Me }) {
  const { t, enumLabel, field } = useI18n();
  const navigate = useNavigate();
  const [rows, load] = useVersions();
  const active = useActive();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [on, setOn] = useState("");
  const current = active.EMBEDDING || "";
  const total = rows.reduce((a, r) => a + r.chunks, 0), done = rows.reduce((a, r) => a + r.embedded, 0);
  const missing = total - done;
  const stale = rows.filter((r) => r.chunks && r.embedding_model && current && r.embedding_model !== current);
  const check = (r: Ver): Check => r.chunks && r.embedded < r.chunks ? { verdict: "FAIL", why: ["tech.why_missing_vec"] }
    : stale.includes(r) ? { verdict: "REVIEW", why: ["tech.why_model_changed"] } : { verdict: "PASS", why: [] };
  const build = () => { setBusy(true); api<{ embedded: number; seconds: number }>("/api/platform/tech/index/build", { method: "POST" })
    .then((r) => { setMsg(t("tech.built", { n: String(r.embedded), s2: String(r.seconds) })); load(); }).finally(() => setBusy(false)); };
  const { th, sort } = useSort<Ver>("index", (r, k) => k === "title" ? r.version_id : k === "index" ? r.index_status : k === "status" ? r.lifecycle_status
    : k === "model" ? r.embedding_model || "" : r.chunks ? r.embedded / r.chunks : 1);
  const shown = sort(rows.filter((r) => !on || r.index_status === on));
  const short = (m: string) => m.split("/").pop();
  return (
    <div className="page wide">
      <Head title={t("menu.index_build")} tip={t("tech.index_tip")}>
        {current && <button className="mtag info link-tag" data-tip={t("tech.current_model_tip")} onClick={() => navigate("/platform/models_tools")}>
          {enumLabel("model_slot", "EMBEDDING")}{t("punct.colon")}{short(current)}</button>}
        {me.account.party === "TT" && <button className="chip primary" disabled={busy || missing === 0} data-tip={t(missing ? "tech.build_tip" : "tech.build_none_tip")} onClick={build}>
          <i className={`ti ${busy ? "ti-loader-2 spin" : "ti-database-plus"}`} aria-hidden="true" />{t("tech.build", { n: missing.toLocaleString() })}</button>}
      </Head>
      {busy && <WaitBar expected={30} text={(p, n) => t("busy.progress", { p: String(p), n: String(n) })} />}
      {msg && <p className="notice-line ok-text"><i className="ti ti-check" aria-hidden="true" />{msg}</p>}
      <Kpis items={[
        { key: "chunks", label: t("tech.chunks"), value: total.toLocaleString(), tip: t("tech.chunks_tip") },
        { key: "cov", label: t("tech.coverage"), value: `${total ? Math.round((1000 * done) / total) / 10 : 0}%`, tip: t("tech.coverage_tip"), tone: missing ? "bad" : "ok",
          sub: t("tech.embedded_sub", { a: done.toLocaleString(), b: total.toLocaleString() }) },
        { key: "stale", label: t("tech.model_mismatch"), value: stale.length, tip: t("tech.model_mismatch_tip"), tone: stale.length ? "warn" : "ok" }]} />
      <div className="filter-row small"><span className="muted">{field("index_status")}</span>
        <div className="seg">{["", "PRODUCTION", "STAGING", "NOT_INDEXED", "REMOVED"].map((s) => (
          <button key={s} className={on === s ? "on" : ""} data-tip={s ? t(`tech.idx_${s}_tip`) : undefined} onClick={() => setOn(s)}>
            {s ? enumLabel("index_status", s) : t("standard.all")} {s ? rows.filter((r) => r.index_status === s).length : rows.length}</button>))}</div></div>
      <table className="table tech-table">
        <thead><tr>{th("title", t("ops.source_col"))}{th("status", field("lifecycle_status"), t("fdef.lifecycle_status"))}{th("index", field("index_status"), t("fdef.index_status"))}
          {th("cov", t("tech.embedded"), t("tech.embedded_tip"), "center")}{th("model", field("embedding_model"), t("fdef.embedding_model"))}<th className="nowrap" data-tip={t("tech.result_tip")}>{t("tech.result")}</th></tr></thead>
        <tbody>{shown.map((r) => (
          <tr key={r.version_id}><td><Title v={r} /></td><td><StatusTag s={r.lifecycle_status} /></td>
            <td><span className={`mtag ${r.index_status === "PRODUCTION" ? "ok" : r.index_status === "STAGING" ? "info" : "grey"}`}>{enumLabel("index_status", r.index_status)}</span></td>
            <td className={`center nowrap ${r.embedded < r.chunks ? "bad-text" : ""}`}>{r.embedded} / {r.chunks}</td>
            <td className={`small mono ${stale.includes(r) ? "warn-text" : "muted"}`}>{r.embedding_model ? short(r.embedding_model) : "—"}</td>
            <td>{r.chunks ? <VerdictTag c={check(r)} /> : <span className="muted">—</span>}</td></tr>))}</tbody>
      </table>
    </div>
  );
}

/** Demo clock: move the system date and run the daily lifecycle job at once (test environment only). */
function DemoClock({ me }: { me: Me }) {
  const { t, lang } = useI18n();
  const [c, setC] = useState<{ today: string; real: string; overridden: boolean } | null>(null);
  const [day, setDay] = useState("");
  const [msg, setMsg] = useState("");
  const [resetting, setResetting] = useState(false);
  const load = () => api<typeof c>("/api/platform/tech/clock").then((x) => { setC(x); setDay(x!.today); });
  useEffect(() => { load(); }, []);
  if (!c) return null;
  const set = (d: string | null) => api<{ changes: unknown[] }>("/api/platform/tech/clock", { method: "POST", body: JSON.stringify({ day: d }) })
    .then((r) => { setMsg(r.changes.length ? t("clock.changes", { n: String(r.changes.length) }) : t("clock.no_changes")); load(); });
  const plus = (n: number) => { const d = new Date(c.today); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
  const tt = me.account.party === "TT";
  const resetDemo = () => {
    askConfirm(t("clock.reset_demo_confirm"), t("clock.reset_demo"), t("button.cancel"), true).then((yes) => {
      if (!yes) return;
      setResetting(true);
      api(`/api/platform/tech/reset-demo?lang=${lang}`, { method: "POST" }).then(() => { setMsg(t("clock.reset_demo_done")); load(); }).finally(() => setResetting(false));
    });
  };
  return (
    <Card title={t("clock.title")} tip={t("clock.hint")} className="clock-card">
      <div className="clock-row">
        <b className={c.overridden ? "info-text" : ""} data-tip={t("clock.today_tip")}>{t("clock.today", { d: c.today })}</b>
        {c.overridden && <span className="small muted">{t("clock.real", { d: c.real })}</span>}
        <span className="grow" />
        {tt && <>
          {[7, 30, 90].map((n) => <button key={n} className="chip" onClick={() => set(plus(n))}>{t("clock.forward", { n: String(n) })}</button>)}
          <input type="date" className="input" value={day} onChange={(e) => setDay(e.target.value)} />
          <button className="chip primary" onClick={() => set(day)}>{t("clock.set")}</button>
          {c.overridden && <button className="chip" onClick={() => set(null)}>{t("clock.reset")}</button>}
          <button className="chip danger" disabled={resetting} data-tip={t("clock.reset_demo_hint")} onClick={resetDemo}>
            <i className={`ti ${resetting ? "ti-loader-2 spin" : "ti-restore"}`} aria-hidden="true" /> {t(resetting ? "clock.resetting" : "clock.reset_demo")}</button>
        </>}
      </div>
      {resetting && <div className="row-end"><WaitBar expected={60} text={(p, n) => t("clock.reset_progress", { p: String(p), n: String(n) })} /></div>}
      {msg && <p className="small ok-text">{msg}</p>}
    </Card>
  );
}

type Hit = { chunk_id: string; version_id: string; clause_no: string | null; page: number; score: number; text: string; lifecycle_status: string };
const SAMPLES = ["tech.sample_1", "tech.sample_2", "tech.sample_3"];

export function TestEnvironment({ me }: { me: Me }) {
  const { t, enumLabel, enumValues } = useI18n();
  const [q, setQ] = useState("");
  const [asOf, setAsOf] = useState("");
  const [region, setRegion] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [r, setR] = useState<{ seconds: number; query_terms: string[]; terms: string[]; hits: Hit[]; notices: { version_id: string; clause_no: string | null; score: number }[] } | null>(null);
  const run = (text = q) => { if (!text.trim()) return; setBusy(true); setOpen(null);
    api<typeof r>("/api/platform/tech/test-search", { method: "POST", body: JSON.stringify({ query: text, as_of: asOf || null, regions: region ? [region] : null }) })
      .then(setR).finally(() => setBusy(false)); };
  return (
    <div className="page wide">
      <Head title={t("menu.test_environment")} tip={t("tech.test_env_tip")} />
      <DemoClock me={me} />
      <Card title={t("tech.search_test")} tip={t("tech.search_test_tip")}>
        <div className="test-bar">
          <input className="input grow" placeholder={t("tech.test_placeholder")} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && run()} />
          <select className="input" value={region} data-tip={t("tech.region_tip")} onChange={(e) => setRegion(e.target.value)}>
            <option value="">{t("glossary.all_regions")}</option>
            {enumValues("region").filter((x) => x !== "ALL").map((x) => <option key={x} value={x}>{enumLabel("region", x)}</option>)}</select>
          <input type="date" className="input" value={asOf} data-tip={t("tech.as_of_tip")} onChange={(e) => setAsOf(e.target.value)} />
          <button className="chip primary" disabled={busy || !q.trim()} onClick={() => run()}><i className={`ti ${busy ? "ti-loader-2 spin" : "ti-search"}`} aria-hidden="true" />{t("tech.run")}</button>
        </div>
        <div className="sample-row small"><span className="muted">{t("tech.samples")}</span>
          {SAMPLES.map((k) => <button key={k} className="chip small" onClick={() => { setQ(t(k)); run(t(k)); }}>{t(k)}</button>)}</div>
        {r && <>
          <div className="test-meta small">
            <span data-tip={t("tech.hits_tip")}><span className="muted">{t("tech.hits")}</span> {r.hits.length}</span>
            <span><span className="muted">{t("tech.elapsed")}</span> {r.seconds} s</span>
            {r.query_terms.length > 0 && <span data-tip={t("tech.query_terms_tip")}><span className="muted">{t("tech.query_terms")}</span> {r.query_terms.join(t("punct.list_sep"))}</span>}
            {r.terms.length > 0 && <span data-tip={t("tech.terms_hit_tip")}><span className="muted">{t("tech.terms_hit")}</span> {r.terms.join(t("punct.list_sep"))}</span>}
          </div>
          {r.hits.length === 0 && <p className="small muted">{t("tech.no_hits")}</p>}
          {r.hits.map((h, i) => (
            <div key={h.chunk_id} className={`hit-row clickable ${open === h.chunk_id ? "on" : ""}`} data-tip={open === h.chunk_id ? undefined : t("tech.hit_row_tip")}
              onClick={() => setOpen(open === h.chunk_id ? null : h.chunk_id)}>
              <div className="hit-head"><b>{i + 1}</b><span className="mono small">{h.version_id}</span>
                {h.clause_no && <span className="small">{t("tech.clause_n", { n: h.clause_no })}</span>}
                <span className="small muted">{t("tech.page_n", { n: String(h.page) })}</span>
                <StatusTag s={h.lifecycle_status} /><span className="grow" />
                <span className="hbar-track score" data-tip={t("tech.score_tip")}><i style={{ width: `${Math.round(h.score * 100)}%` }} /></span><span className="small mono">{h.score.toFixed(3)}</span></div>
              <div className="small muted chunk-text">{h.text}</div>
              {open === h.chunk_id && <div className="hit-src" onClick={(e) => e.stopPropagation()}><PdfView versionId={h.version_id} rects={null} page={h.page} width={480} /></div>}
            </div>
          ))}
          {r.notices.length > 0 && <p className="small"><span className="mtag info" data-tip={t("tech.notices_tip")}>{t("tech.notices")}</span> {r.notices.map((n) => `${n.version_id} ${n.clause_no || ""}`).join(t("punct.list_sep"))}</p>}
        </>}
      </Card>
    </div>
  );
}

type Rel = { release_id: string; request_id: string; status: string; created_at: string; request_type: string; asset_id: string | null; title: string; title_zh: string | null;
  version_number: string; effective_date: string | null; version_id: string | null; lifecycle_status: string | null; decided_by: string | null;
  last_actor: string | null; last_at: string | null; last_reason: string | null };

export function ReleaseRecords({ me }: { me: Me }) {
  const { t, enumLabel, accountName, field, lang } = useI18n();
  const navigate = useNavigate();
  const [rows, setRows] = useState<Rel[]>([]);
  const [why, setWhy] = useState<{ id: string; text: string } | null>(null);
  const [err, setErr] = useState("");
  const [on, setOn] = useState("");
  const load = () => api<Rel[]>("/api/platform/tech/releases").then(setRows);
  useEffect(() => { load(); }, []);
  const act = (id: string, action: string, reason?: string) => api(`/api/platform/tech/releases/${id}/${action}`, { method: "POST", body: JSON.stringify({ reason }) })
    .then(() => { setWhy(null); setErr(""); load(); }).catch((e) => setErr(e.message));
  const tt = me.account.party === "TT";
  const n = (s: string) => rows.filter((r) => r.status === s).length;
  const TONES: Record<string, string> = { PENDING: "info", RELEASED: "ok", ROLLED_BACK: "bad" };
  return (
    <div className="page wide">
      <Head title={t("menu.release_records")} tip={t("tech.release_tip")} />
      <Kpis on={on} pick={setOn} items={["PENDING", "RELEASED", "ROLLED_BACK"].map((s) => ({ key: s, label: enumLabel("release_status", s), value: n(s),
        tip: t(`tech.rel_${s}_def`), tone: n(s) ? (s === "PENDING" ? "warn" : TONES[s]) : "zero" }))} />
      <table className="table tech-table">
        <thead><tr><th>{t("tech.release")}</th><th>{t("ops.source_col")}</th><th className="nowrap">{t("tech.change_type")}</th>
          <th className="nowrap" data-tip={t("fdef.effective_date")}>{field("effective_date")}</th><th className="nowrap" data-tip={t("tech.rel_status_tip")}>{t("tech.status")}</th>
          <th className="nowrap" data-tip={t("tech.decided_tip")}>{t("tech.decided_by")}</th><th className="nowrap">{t("tech.last_action")}</th><th /></tr></thead>
        <tbody>{rows.filter((r) => !on || r.status === on).map((r) => (
          <Fragment key={r.release_id}>
            <tr>
              <td className="mono small nowrap">{r.release_id}
                <div><button className="link-btn mono small" data-tip={t("tech.open_request_tip")} onClick={() => navigate(`/platform/request?id=${r.request_id}`)}>{r.request_id}</button></div></td>
              <td>{(lang === "zh" && r.title_zh) || r.title} v{r.version_number}{r.lifecycle_status && <> <StatusTag s={r.lifecycle_status} /></>}</td>
              <td className="small nowrap">{enumLabel("request_type", r.request_type)}</td>
              <td className="small nowrap">{r.effective_date || "—"}</td>
              <td><span className={`mtag ${TONES[r.status] || "grey"}`}>{enumLabel("release_status", r.status)}</span></td>
              <td className="small nowrap">{r.decided_by ? accountName(r.decided_by) : "—"}</td>
              <td className="small">{r.last_actor ? accountName(r.last_actor) : ""}{r.last_at && <div className="muted">{r.last_at.slice(0, 16).replace("T", " ")}</div>}
                {r.last_reason && <div className="muted">{r.last_reason}</div>}</td>
              <td><div className="row-end nowrap">
                {tt && r.status === "PENDING" && <button className="chip primary" data-tip={t("tech.execute_tip")} onClick={() => act(r.release_id, "execute")}>{t("tech.execute")}</button>}
                {tt && r.status === "RELEASED" && r.lifecycle_status === "PENDING_EFFECTIVE" &&
                  <button className="chip danger" data-tip={t("tech.rollback_tip")} onClick={() => setWhy({ id: r.release_id, text: "" })}>{t("tech.rollback")}</button>}
                {tt && r.status === "ROLLED_BACK" && <button className="chip primary" data-tip={t("tech.rerelease_tip")} onClick={() => act(r.release_id, "rerelease")}>{t("tech.rerelease")}</button>}
                <button className="icon-btn" data-tip={t("audit.trail_tip")} onClick={() => navigate(`/platform/audit_log?object=${r.release_id}`)}><i className="ti ti-history" aria-hidden="true" /></button>
              </div></td>
            </tr>
            {why?.id === r.release_id && <tr><td colSpan={8}><div className="why-box column">
              <input className="input" placeholder={t("tech.rollback_reason")} value={why.text} onChange={(e) => setWhy({ ...why, text: e.target.value })} />
              {err && <span className="small bad-text">{err}</span>}
              <div className="row-end"><button className="chip" onClick={() => setWhy(null)}>{t("button.cancel")}</button>
                <button className="chip danger" disabled={!why.text.trim()} onClick={() => act(r.release_id, "rollback", why.text)}>{t("button.confirm")}</button></div></div></td></tr>}
          </Fragment>))}
          {rows.length === 0 && <tr><td colSpan={8} className="muted small">{t("tech.no_releases")}</td></tr>}</tbody>
      </table>
    </div>
  );
}

type Cat = { category: string; n: number; passed: number; answer_n: number; retrieval: number; citation: number; facts_ok: number; facts_total: number; seconds: number };
type RQ = { eval_version: string; run_date: string; questions: number; passed: number; retrieval_hit_rate: number; citation_hit_rate: number;
  fact_recall: number | null; refusal_ok: number; refusal_n: number; leaks: number; by_category: Cat[];
  failed: { id: string; category: string; question: string; question_en: string | null; expect: string; retrieval_hit: boolean | null; citation_hit: boolean | null; facts: string | null }[];
  live: { questions: number; no_evidence: number; avg_retrieved: number; outside_access: number; p50_ms: number; p90_ms: number };
  params: { k: number; rrf_k: number; notice_min: number }; components: Record<string, string | null> };

export function RetrievalQuality({ me }: { me: Me }) {
  const { t, lang } = useI18n();
  const [d, setD] = useState<RQ | null>(null);
  useEffect(() => { api<RQ>("/api/platform/tech/retrieval-quality").then(setD); }, []);
  if (!d) return <div className="page" />;
  const pct = (x: number | null) => (x === null ? "—" : `${Math.round(x * 1000) / 10}%`);
  const ratio = (a: number, b: number) => (b ? `${a}/${b}` : "—");
  const period = t("tech.rq_period", { v: d.eval_version, date: d.run_date });
  const offline: KpiItem[] = [
    { key: "pass", label: t("tech.m_pass"), value: `${d.passed}/${d.questions}`, tip: t("tech.m_pass_tip") },
    { key: "recall", label: t("tech.m_recall"), value: pct(d.retrieval_hit_rate), tip: t("tech.m_recall_tip"), sub: t("tech.ragas_recall") },
    { key: "cite", label: t("tech.m_cite"), value: pct(d.citation_hit_rate), tip: t("tech.m_cite_tip"), sub: t("tech.ragas_precision") },
    { key: "facts", label: t("tech.m_facts"), value: pct(d.fact_recall), tip: t("tech.m_facts_tip"), sub: t("tech.ragas_correct") },
    { key: "refuse", label: t("tech.m_refuse"), value: ratio(d.refusal_ok, d.refusal_n), tip: t("tech.m_refuse_tip") },
    { key: "leak", label: t("ops.leaks"), value: d.leaks, tip: t("ops.leaks_def"), tone: d.leaks ? "bad" : "ok" }];
  const live: KpiItem[] = [
    { key: "q", label: t("tech.l_questions"), value: d.live.questions, tip: t("tech.l_questions_tip") },
    { key: "ne", label: t("tech.no_evidence_rate"), value: d.live.questions ? `${Math.round((100 * d.live.no_evidence) / d.live.questions)}%` : "—", tip: t("tech.no_evidence_tip") },
    { key: "t", label: t("tech.answer_time"), value: `${(d.live.p50_ms / 1000).toFixed(1)} s`, tip: t("tech.answer_time_tip"), sub: t("tech.p90", { s: (d.live.p90_ms / 1000).toFixed(1) }) },
    { key: "src", label: t("tech.avg_retrieved"), value: d.live.avg_retrieved, tip: t("tech.avg_retrieved_tip") },
    { key: "blk", label: t("tech.outside_access"), value: d.live.outside_access, tip: t("tech.outside_access_tip") }];
  const answerCat = (c: Cat) => c.answer_n > 0;
  const cats = (print: boolean) => (
    <table className="table cat-quality">
      <thead><tr><th>{t("tech.category")}</th><th>{t("tech.m_pass")}</th>
        <th className="center nowrap" data-tip={print ? undefined : t("tech.m_recall_tip")}>{t("tech.m_recall")}</th>
        <th className="center nowrap" data-tip={print ? undefined : t("tech.m_cite_tip")}>{t("tech.m_cite")}</th>
        <th className="center nowrap" data-tip={print ? undefined : t("tech.m_facts_tip")}>{t("tech.m_facts")}</th>
        <th className="center nowrap">{t("tech.avg_seconds")}</th></tr></thead>
      <tbody>{d.by_category.map((c) => (
        <tr key={c.category}><td className="nowrap"><span className={print ? "" : "has-tip"} data-tip={print ? undefined : t(`eval.${c.category}_tip`)}>{t(`eval.${c.category}`)}</span></td>
          <td className="pass-cell"><span className="hbar-track"><i style={{ width: `${(100 * c.passed) / c.n}%` }} /></span>
            <span className={`small ${c.passed < c.n ? "bad-text" : ""}`}>{c.passed}/{c.n}</span></td>
          {answerCat(c) ? <>
            <td className={`center ${c.retrieval < c.answer_n ? "bad-text" : ""}`}>{c.retrieval}/{c.answer_n}</td>
            <td className={`center ${c.citation < c.answer_n ? "bad-text" : ""}`}>{c.citation}/{c.answer_n}</td>
            <td className={`center ${c.facts_ok < c.facts_total ? "bad-text" : ""}`}>{ratio(c.facts_ok, c.facts_total)}</td></>
            : <td colSpan={3} className="center small muted">{t("tech.refusal_only")}</td>}
          <td className="center">{c.seconds}</td></tr>))}</tbody>
    </table>);
  const failReason = (f: RQ["failed"][number]) => f.expect !== "ANSWER" ? t("tech.f_refusal")
    : !f.retrieval_hit ? t("tech.f_retrieval") : !f.citation_hit ? t("tech.f_citation") : t("tech.f_facts", { n: f.facts || "" });
  const failed = (
    <table className="table">
      <thead><tr><th>{t("tech.q_id")}</th><th>{t("tech.category")}</th><th>{t("tech.question")}</th><th className="nowrap" data-tip={t("tech.fail_at_tip")}>{t("tech.fail_at")}</th></tr></thead>
      <tbody>{d.failed.map((f) => <tr key={f.id}><td className="mono small">{f.id}</td><td className="small nowrap">{t(`eval.${f.category}`)}</td>
        <td className="small">{lang === "en" && f.question_en ? f.question_en : f.question}</td><td className="small bad-text nowrap">{failReason(f)}</td></tr>)}</tbody>
    </table>);
  const C = d.components;
  const steps: [string, string | null, ReactNode][] = [
    ["tech.s_expand", C.HELPER, null],
    ["tech.s_hybrid", C.EMBEDDING, <span data-tip={t("tech.param_rrf_tip")}>{t("tech.param_rrf")} {d.params.rrf_k}</span>],
    ["tech.s_rerank", C.RERANK, <span data-tip={t("tech.param_k_tip")}>{t("tech.param_k")} {d.params.k}</span>],
    ["tech.s_notice", null, <span data-tip={t("tech.param_notice_tip")}>{t("tech.param_notice")} {d.params.notice_min}</span>],
    ["tech.s_answer", C.ANSWER, null]];
  const chain = (
    <ol className="chain">{steps.map(([k, comp, param]) => (
      <li key={k}><b data-tip={t(`${k}_tip`)} className="has-tip">{t(k)}</b>
        {comp && <span className="mono small muted">{comp.split("/").pop()}</span>}{param && <span className="small">{param}</span>}</li>))}</ol>);
  return (
    <div className="page wide">
      <Head title={t("menu.retrieval_quality")} tip={t("tech.rq_tip")}>
        <span className="mtag grey" data-tip={t("tech.rq_period_tip")}><i className="ti ti-calendar" aria-hidden="true" />{period}</span>
        <ExportReport me={me} title={t("menu.retrieval_quality")} period={period} asOf={d.run_date} body={() => (<>
          <h3>{t("tech.offline")}</h3>
          <div className="dash-kpis">{offline.map((k) => <div key={k.key} className="kpi"><span className="small muted">{k.label}</span><b>{k.value}</b><span className="small muted">{k.tip}</span></div>)}</div>
          <h3>{t("tech.online")}</h3>
          <div className="dash-kpis">{live.map((k) => <div key={k.key} className="kpi"><span className="small muted">{k.label}</span><b>{k.value}</b><span className="small muted">{k.tip}</span></div>)}</div>
          <h3>{t("tech.by_category")}</h3>{cats(true)}
          <h3>{t("tech.chain")}</h3>{chain}
          {d.failed.length > 0 && <><h3>{t("tech.failed", { n: String(d.failed.length) })}</h3>{failed}</>}</>)} />
      </Head>
      <div className="section-label small muted" data-tip={t("tech.offline_tip")}>{t("tech.offline")}</div>
      <Kpis items={offline} />
      <div className="section-label small muted" data-tip={t("tech.online_tip")}>{t("tech.online")}</div>
      <Kpis items={live} />
      <div className="dash-grid wide-left">
        <Card title={t("tech.by_category")} tip={t("tech.by_category_tip")}>{cats(false)}</Card>
        <Card title={t("tech.chain")} tip={t("tech.chain_tip")}>{chain}
          <p className="small muted"><i className="ti ti-info-circle" aria-hidden="true" /> {t("tech.params_note")}</p></Card>
      </div>
      {d.failed.length > 0 && <Card title={t("tech.failed", { n: String(d.failed.length) })} tip={t("tech.failed_tip")}>{failed}</Card>}
    </div>
  );
}

type SS = { postgres: { ok: boolean; ms: number; size_mb: number; chunks: number }; neo4j: { ok: boolean; ms?: number; nodes?: number };
  retrieval_models: { ok: boolean; names: string[] }; generation: { ok: boolean; names: string[]; last_call: string | null };
  checked_at: string; usage: { purpose: string; model: string; tokens: number; calls: number; ms: number; last: string }[];
  budget: { model: string; used: number; limit: number }[] };

export function SystemStatus() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [d, setD] = useState<SS | null>(null);
  const [busy, setBusy] = useState(false);
  const [at, setAt] = useState("");
  const load = () => { setBusy(true); api<SS>("/api/platform/tech/system-status").then((x) => { setD(x); setAt(new Date().toTimeString().slice(0, 5)); }).finally(() => setBusy(false)); };
  useEffect(() => { load(); }, []);
  if (!d) return <div className="page" />;
  const names = (xs: string[]) => [...new Set(xs)].map((x) => x.split("/").pop()).join(t("punct.list_sep"));
  const svc: [string, boolean, string][] = [
    ["postgres", d.postgres.ok, t("tech.svc_pg_sub", { ms: String(d.postgres.ms), mb: String(d.postgres.size_mb), n: d.postgres.chunks.toLocaleString() })],
    ["neo4j", d.neo4j.ok, d.neo4j.ok ? t("tech.svc_neo_sub", { ms: String(d.neo4j.ms), n: String(d.neo4j.nodes) }) : ""],
    ["retrieval", d.retrieval_models.ok, names(d.retrieval_models.names)],
    ["generation", d.generation.ok, names(d.generation.names)]];
  const k = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${Math.round(n / 1e3).toLocaleString()}k` : String(n));
  const month = d.budget.reduce((a, b) => a + b.used, 0);
  return (
    <div className="page wide">
      <Head title={t("menu.system_status")} tip={t("tech.status_tip")}>
        <span className="small muted" data-tip={t("tech.checked_tip")}>{t("tech.checked_at", { t: at })}</span>
        <button className="chip" disabled={busy} onClick={load}><i className={`ti ${busy ? "ti-loader-2 spin" : "ti-refresh"}`} aria-hidden="true" />{t("tech.refresh")}</button>
        <button className="chip" data-tip={t("tech.to_models_tip")} onClick={() => navigate("/platform/models_tools")}><i className="ti ti-adjustments" aria-hidden="true" />{t("menu.models_tools")}</button>
      </Head>
      <div className="kpi-row">{svc.map(([key, ok, sub]) => (
        <div key={key} className={`kpi ${ok ? "ok" : "bad"}`} data-tip={t(`tech.svc_${key}_tip`)}><span className="small muted">{t(`tech.svc_${key}`)}</span>
          <b><i className={`ti ${ok ? "ti-circle-check" : "ti-alert-circle"}`} aria-hidden="true" /> {t(ok ? "tech.up" : "tech.down")}</b><span className="small muted">{sub}</span></div>))}</div>
      <div className="dash-grid two">
        <Card title={t("tech.tokens_month")} tip={t("tech.tokens_month_tip")}>
          {d.budget.length === 0 && <p className="small muted">{t("tech.no_calls")}</p>}
          {d.budget.map((q) => q.limit
            ? <Bar key={q.model} label={q.model} n={q.used} max={q.limit} tone={q.used > 0.8 * q.limit ? "bad" : ""} text={`${k(q.used)} / ${k(q.limit)}`} />
            : <Bar key={q.model} label={q.model} n={q.used} max={month} text={`${k(q.used)}  ${Math.round((100 * q.used) / Math.max(1, month))}%`} />)}
          <p className="small muted">{t("tech.month_total", { n: k(month) })}</p>
        </Card>
        <Card title={t("tech.usage")} tip={t("tech.usage_tip")}>
          <table className="table"><thead><tr><th>{t("tech.purpose")}</th><th>{t("tech.model")}</th><th className="num">{t("tech.calls")}</th>
            <th className="num">{t("tech.tokens")}</th><th className="num nowrap" data-tip={t("tech.avg_s_tip")}>{t("tech.avg_s")}</th></tr></thead>
            <tbody>{d.usage.map((u) => <tr key={u.model + u.purpose}><td className="nowrap" data-tip={t(`tech.purpose_${u.purpose}_tip`)}>{t(`tech.purpose_${u.purpose}`)}</td>
              <td className="small mono">{u.model}</td><td className="num">{u.calls}</td><td className="num">{Number(u.tokens).toLocaleString()}</td>
              <td className="num">{(u.ms / 1000).toFixed(1)}</td></tr>)}</tbody></table>
        </Card>
      </div>
    </div>
  );
}

type Model = { model_id: number; slot: string; name: string; location: string; endpoint: string | null; note: string | null; active: boolean };
const SLOTS = ["ANSWER", "HELPER", "EMBEDDING", "RERANK", "PARSER", "CHUNKER", "VECTOR_STORE", "GRAPH_STORE"];

export function ModelsTools({ me }: { me: Me }) {
  const { t, enumLabel } = useI18n();
  const [rows, setRows] = useState<Model[]>([]);
  const [adding, setAdding] = useState<string | null>(null);
  const [draft, setDraft] = useState({ name: "", location: "CLOUD", endpoint: "", note: "" });
  const load = () => api<Model[]>("/api/platform/tech/models").then(setRows);
  useEffect(() => { load(); }, []);
  const tt = me.account.party === "TT";
  const activate = (id: number) => api(`/api/platform/tech/models/${id}/activate`, { method: "POST" }).then(load);
  const add = (slot: string) => api("/api/platform/tech/models", { method: "POST", body: JSON.stringify({ slot, ...draft }) })
    .then(() => { setAdding(null); setDraft({ name: "", location: "CLOUD", endpoint: "", note: "" }); load(); });
  return (
    <div className="page wide">
      <Head title={t("menu.models_tools")} tip={t("tech.models_tip")} />
      <div className="model-grid">
        {SLOTS.map((slot) => {
          const opts = rows.filter((r) => r.slot === slot);
          const cur = opts.find((r) => r.active);
          return (
            <section key={slot} className="dash-card">
              <h3><span className="has-tip" data-tip={t(`tech.slot_${slot}_tip`)}>{enumLabel("model_slot", slot)}</span>
                <span className="small muted"> {t("tech.options_n", { n: String(opts.length) })}</span></h3>
              <select className="input" disabled={!tt} data-tip={tt ? t("tech.switch_tip") : undefined} value={cur?.model_id ?? ""} onChange={(e) => activate(Number(e.target.value))}>
                {opts.map((o) => <option key={o.model_id} value={o.model_id}>{o.name}</option>)}
              </select>
              {cur && <div className="model-meta small">
                <span className={`mtag ${cur.location === "LOCAL" ? "ok" : "info"}`} data-tip={t(`tech.loc_${cur.location}_tip`)}>{enumLabel("model_location", cur.location)}</span>
                {cur.endpoint && <span className="mono muted" data-tip={t("tech.endpoint_tip")}>{cur.endpoint}</span>}
                {cur.location === "CLOUD" && <span className="muted" data-tip={t("tech.key_tip")}><i className="ti ti-key" aria-hidden="true" /> {t("tech.key_on_server")}</span>}
                {cur.note && <span className="muted">{cur.note}</span>}
              </div>}
              {tt && (adding === slot ? (
                <div className="why-box column">
                  <input className="input" placeholder={t("tech.name")} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
                  <div className="seg">{["LOCAL", "CLOUD"].map((l) => <button key={l} className={draft.location === l ? "on" : ""} onClick={() => setDraft({ ...draft, location: l })}>{enumLabel("model_location", l)}</button>)}</div>
                  <input className="input" placeholder={t("tech.endpoint")} value={draft.endpoint} onChange={(e) => setDraft({ ...draft, endpoint: e.target.value })} />
                  <input className="input" placeholder={t("tech.note")} value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} />
                  <div className="row-end"><button className="chip" onClick={() => setAdding(null)}>{t("button.cancel")}</button>
                    <button className="chip primary" disabled={!draft.name.trim()} onClick={() => add(slot)}>{t("button.confirm")}</button></div>
                </div>
              ) : <button className="link-btn small" data-tip={t("tech.add_tip")} onClick={() => setAdding(slot)}><i className="ti ti-plus" aria-hidden="true" />{t("tech.add_model")}</button>)}
            </section>
          );
        })}
      </div>
    </div>
  );
}

type Reg = { entity: string; field_code: string; scope: string; data_type: string; enum_code: string | null; filled_by: string; required: boolean;
  label_en: string | null; label_zh: string | null; filterable: boolean; status: string; standard_version: string; request_id: string | null };
const LAYERS = ["asset", "asset_version", "clause", "chunk"];

export function FieldConfiguration() {
  const { t, enumLabel, field, lang } = useI18n();
  const navigate = useNavigate();
  const [d, setD] = useState<{ standard_version: string; registry: Reg[] } | null>(null);
  const [entity, setEntity] = useState("asset_version");
  const [scope, setScope] = useState("");
  useEffect(() => { api<typeof d>("/api/platform/tech/fields").then(setD); }, []);
  const name = (r: Reg) => (lang === "zh" ? r.label_zh : r.label_en) || field(r.field_code);
  const { th, sort } = useSort<Reg>("field_code", (r, k) => k === "name" ? name(r) : String((r as unknown as Record<string, unknown>)[k] ?? ""));
  if (!d) return <div className="page" />;
  const all = d.registry.filter((r) => r.entity === entity && r.field_code !== "ext");
  const rows = sort(all.filter((r) => !scope || r.scope === scope));
  const ents = [...new Set(d.registry.map((r) => r.entity))];
  const tab = (e: string) => (
    <button key={e} className={`tab ${entity === e ? "active" : ""}`} data-tip={t(`entity.${e}_tip`)} onClick={() => setEntity(e)}>
      {t(`entity.${e}`)}<span className="tab-n">{d.registry.filter((r) => r.entity === e && r.field_code !== "ext").length}</span></button>);
  return (
    <div className="page wide">
      <Head title={t("menu.field_configuration")} tip={t("tech.fields_tip")}>
        <button className="mtag ok link-tag" data-tip={t("tech.std_link_tip")} onClick={() => navigate("/platform/metadata_standard")}>{t("tech.std_version", { v: d.standard_version })}</button></Head>
      <div className="tabs layers">
        <span className="layer-chain" data-tip={t("standard.layers_tip")}>
          {LAYERS.filter((e) => ents.includes(e)).map((e, i) => <span key={e} className="layer">{i > 0 && <i className="ti ti-chevron-right muted" aria-hidden="true" />}{tab(e)}</span>)}
        </span>
        <span className="layer-sep" />
        {ents.filter((e) => !LAYERS.includes(e)).map(tab)}
      </div>
      <div className="filter-row small"><span className="muted">{t("tech.scope")}</span>
        <div className="seg">{["", "CORE", "EXTENSION"].map((s) => (
          <button key={s} className={scope === s ? "on" : ""} data-tip={s ? t(`tech.scope_${s}_tip`) : undefined} onClick={() => setScope(s)}>
            {s ? enumLabel("field_scope", s) : t("standard.all")} {s ? all.filter((r) => r.scope === s).length : all.length}</button>))}</div></div>
      <table className="table std-table">
        <thead><tr>{th("name", t("tech.field"))}{th("data_type", t("tech.type"), t("tech.type_tip"))}
          <th className="nowrap" data-tip={t("tech.enum_tip")}>{t("tech.enum_code")}</th>{th("filled_by", t("tech.filled_by"))}
          <th className="nowrap center" data-tip={t("standard.required_tip")}>{t("tech.required")}</th>
          <th className="nowrap center" data-tip={t("standard.filterable_tip")}>{t("tech.filterable")}</th>
          {th("scope", t("tech.scope"), t("tech.scope_tip"))}{th("status", t("tech.status"), t("tech.field_status_tip"))}
          <th className="nowrap" data-tip={t("tech.registered_tip")}>{t("tech.registered")}</th></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.field_code}>
            <td data-tip={r.scope === "CORE" ? t(`fdef.${r.field_code}`) : undefined}><b>{name(r)}</b><div className="small muted mono">{r.field_code}</div></td>
            <td className="small nowrap">{t(`type.${r.data_type}`)}<div className="muted mono">{r.data_type}</div></td>
            <td className="small mono muted">{r.enum_code || "—"}</td>
            <td className="small nowrap">{enumLabel("party", r.filled_by)}</td>
            <td className="center">{r.required ? <span className="mtag bad req-tag">{t("standard.required_tag")}</span> : ""}</td>
            <td className="center">{r.filterable ? <i className="ti ti-filter accent-text" aria-hidden="true" data-tip={t("standard.filterable_tip")} /> : ""}</td>
            <td><span className={`mtag ${r.scope === "CORE" ? "grey" : "info"}`}>{enumLabel("field_scope", r.scope)}</span></td>
            <td><span className={`mtag ${r.status === "ACTIVE" ? "ok" : "warn"}`}>{enumLabel("field_status", r.status)}</span></td>
            <td className="small nowrap">{r.standard_version}{r.request_id && <div><button className="link-btn mono small" onClick={() => navigate(`/platform/request?id=${r.request_id}`)}>{r.request_id}</button></div>}</td>
          </tr>))}</tbody>
      </table>
      <div className="legend-row small"><span data-tip={t("tech.field_change_tip")}><i className="ti ti-info-circle" aria-hidden="true" />{t("tech.field_change_hint")}</span></div>
    </div>
  );
}
