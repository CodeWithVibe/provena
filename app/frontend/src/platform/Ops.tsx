// Knowledge operations: adoption dashboard (management view), quality report (with monthly answer sampling),
// knowledge gaps, feedback tickets and readiness assessment.
import { ReactNode, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, Me, session } from "../api";
import { useI18n } from "../i18n";
import { ExportReport } from "./Report";

type Adoption = {
  go_live: string; today: string; simulated_before: string;
  kpis: { active_users: number; active_users_prev: number; questions: number; questions_prev: number; first_contact_resolution: number;
    rephrase_rate: number; deflection: number; sampled_accuracy: number; sampled: number; release_to_visible_days: number | null };
  trend: { month: string; questions: number; consultations: number; users: number }[];
  funnel: { key: string; n: number }[];
  departments: { dept: string; per_user_week: number }[];
  intents: Record<string, number>;
  before_after: { consultations_per_month: number[]; answer_time: string[]; traceable: string[]; release_visibility: string[] };
  top_questions: { question: string; n: number }[];
  attention: { gaps: number; tickets: number; pending: { request_id: string; effective: string }[] };
};

export function Card({ title, sub, children, className = "", tip }: { title: string; sub?: string; children: ReactNode; className?: string; tip?: string }) {
  return <section className={`dash-card ${className}`}><h3><span data-tip={tip} className={tip ? "has-tip" : ""}>{title}</span>{sub && <span className="small muted"> {sub}</span>}</h3>{children}</section>;
}

export function Bar({ label, n, max, text, tone = "" }: { label: string; n: number; max: number; text: string; tone?: string }) {
  return (
    <div className="hbar"><span className="hbar-label">{label}</span>
      <span className="hbar-track"><i className={tone} style={{ width: `${max ? Math.max(2, (100 * n) / max) : 0}%` }} /></span>
      <span className="hbar-val">{text}</span></div>
  );
}

function Delta({ cur, prev }: { cur: number; prev: number }) {
  const { t } = useI18n();
  if (!prev) return null;
  const d = Math.round((100 * (cur - prev)) / prev);
  return <span className={`small ${d >= 0 ? "ok-text" : "bad-text"}`}>{d >= 0 ? "▲" : "▼"} {Math.abs(d)}% {t("ops.mom")}</span>;
}

function Trend({ data, goLive }: { data: Adoption["trend"]; goLive: string }) {
  const { t } = useI18n();
  const W = 460, H = 170, L = 34, R = 26, T = 14, B = 26;
  const max = Math.max(...data.map((d) => Math.max(d.questions, d.consultations))) * 1.1 || 1;
  const x = (i: number) => L + (i * (W - L - R)) / (data.length - 1);
  const y = (v: number) => T + (H - T - B) * (1 - v / max);
  const line = (k: "questions" | "consultations") => data.map((d, i) => `${x(i)},${y(d[k])}`).join(" ");
  const gi = data.findIndex((d) => d.month === goLive.slice(0, 7));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="trend-svg">
      {[0, 0.5, 1].map((f) => <line key={f} x1={L} x2={W - R} y1={y(max * f / 1.1)} y2={y(max * f / 1.1)} className="grid" />)}
      {gi >= 0 && <><line x1={x(gi)} x2={x(gi)} y1={T - 4} y2={H - B} className="golive" /><text x={x(gi) + 4} y={T + 6} className="golive-t">{t("ops.go_live")}</text></>}
      <polyline points={line("consultations")} className="l-consult" />
      <polyline points={line("questions")} className="l-ask" />
      {data.map((d, i) => <circle key={i} cx={x(i)} cy={y(d.questions)} r={3} className="p-ask"><title>{`${d.month}: ${d.questions}`}</title></circle>)}
      {data.map((d, i) => <text key={d.month} x={x(i)} y={H - 8} className="axis" textAnchor="middle">{d.month}</text>)}
    </svg>
  );
}

// Plain answer text for a short preview: no citation markers, markdown emphasis or internal codes
const plain = (pts: string[] | null) => (pts || []).join(" ").replace(/\[S?\d+\]/g, "").replace(/\*\*/g, "")
  .replace(/[\uff08(]?\b(INT|EXT)-[A-Z0-9-]+(@[\w.-]+)?[\uff09)]?/g, "").replace(/\s+/g, " ").trim();

export function AdoptionDashboard({ me }: { me: Me }) {
  const { t, enumLabel } = useI18n();
  const navigate = useNavigate();
  const [d, setD] = useState<Adoption | null>(null);
  useEffect(() => { api<Adoption>("/api/platform/ops/adoption").then(setD); }, []);
  if (!d) return <div className="page" />;
  const k = d.kpis;
  const kpis: [string, string, ReactNode][] = [
    ["ops.active_users", String(k.active_users), <Delta cur={k.active_users} prev={k.active_users_prev} />],
    ["ops.questions", k.questions.toLocaleString(), <Delta cur={k.questions} prev={k.questions_prev} />],
    ["ops.fcr", `${k.first_contact_resolution}%`, <span className="small muted">{t("ops.rephrase", { n: String(k.rephrase_rate) })}</span>],
    ["ops.deflection", `${k.deflection}%`, <span className="small muted">{t("ops.deflection_sub")}</span>],
    ["ops.sampled_accuracy", `${k.sampled_accuracy}%`, <span className="small muted">{t("ops.sampled_sub", { n: String(k.sampled) })}</span>],
    ["ops.visible_days", k.release_to_visible_days === null ? "—" : t("ops.days", { n: String(k.release_to_visible_days) }), <span className="small muted">{t("ops.visible_sub")}</span>],
  ];
  const fmax = d.funnel[0]?.n || 1;
  // business question types, then everything else (greetings, identity, help, abuse) as one grey bar
  const BUSINESS = ["POLICY_QUESTION", "DOCUMENT_PREP", "TASK_ASSIST", "OUT_OF_SCOPE"];
  const other = Object.entries(d.intents).filter(([kk]) => !BUSINESS.includes(kk)).reduce((a, [, n]) => a + n, 0);
  const intents: [string, number][] = [...BUSINESS.filter((kk) => d.intents[kk]).map((kk) => [kk, d.intents[kk]] as [string, number]),
    ...(other ? [["OTHER", other] as [string, number]] : [])];
  const itotal = Math.max(1, intents.reduce((a, [, n]) => a + n, 0));
  const imax = Math.max(1, ...intents.map(([, n]) => n));
  const dmax = Math.max(1, ...d.departments.map((x) => x.per_user_week || 0));
  const ba = d.before_after;
  const cpm = ba.consultations_per_month;
  const period = t("report.month_to_date", { from: `${d.today.slice(0, 7)}-01`, to: d.today });
  const body = (print: boolean) => (<>
      <div className="dash-kpis">
        {kpis.map(([key, v, sub]) => (
          <div key={key} className="kpi" data-tip={print ? undefined : t(`${key}_def`)}><span className="small muted">{t(key)} {!print && <i className="ti ti-info-circle" aria-hidden="true" />}</span><b>{v}</b>{sub}
            {print && <span className="small muted">{t(`${key}_def`)}</span>}</div>
        ))}
      </div>
      <div className="dash-grid">
        <Card title={t("ops.trend")} sub={t("ops.trend_sub")} tip={t("ops.trend_tip")}>
          <Trend data={d.trend} goLive={d.go_live} />
          <div className="legend-row small"><span><span className="cal-dot" style={{ background: "var(--accent)" }} />{t("ops.assistant_questions")}</span><span><span className="cal-dot bad" />{t("ops.human_consultations")}</span></div>
        </Card>
        <Card title={t("ops.before_after")} className="major" tip={t("ops.before_after_tip")}>
          <table className="table ba">
            <thead><tr><th /><th>{t("ops.before")}</th><th>{t("ops.after")}</th></tr></thead>
            <tbody>
              <tr><td>{t("ops.ba_answer_time")}</td><td>{t("ops.ba_days", { n: ba.answer_time[0] })}</td><td className="ok-text">{t("ops.ba_seconds", { n: ba.answer_time[1] })}</td></tr>
              <tr><td>{t("ops.ba_consultations")}</td><td>{cpm[0]}</td><td className="ok-text">{cpm[1]} <span className="small">▼ {Math.round(100 * (cpm[0] - cpm[1]) / Math.max(1, cpm[0]))}%</span></td></tr>
              <tr><td>{t("ops.ba_traceable")}</td><td>{t("ops.ba_partial")}</td><td className="ok-text">100%</td></tr>
              <tr><td>{t("ops.ba_visibility")}</td><td>{t("ops.ba_email")}</td><td className="ok-text">{t("ops.ba_on_release")}</td></tr>
            </tbody>
          </table>
        </Card>
        <Card title={t("ops.distribution")} tip={t("ops.distribution_tip")}>
          <h4 className="dash-sub">{t("ops.departments")}</h4>
          {d.departments.map((x) => <Bar key={x.dept} label={enumLabel("department", x.dept)} n={x.per_user_week} max={dmax} text={String(x.per_user_week)} />)}
          <Bar label={t("ops.other_depts")} n={0} max={1} text={t("topbar.not_connected")} tone="grey" />
          <h4 className="dash-sub">{t("ops.intents")}</h4>
          {intents.map(([kk, n]) => <Bar key={kk} label={kk === "OTHER" ? t("ops.non_business") : enumLabel("question_intent", kk)} n={n} max={imax}
            text={`${Math.round((100 * n) / itotal)}%`} tone={kk === "OTHER" ? "grey" : ""} />)}
        </Card>
        <Card title={t("ops.funnel")} sub={t("ops.last_3_months")} className="major" tip={t("ops.funnel_note")}>
          {d.funnel.map((f, i) => <Bar key={f.key} label={t(`ops.f_${f.key}`)} n={f.n} max={fmax} tone={f.key === "consulted" ? "bad" : ""}
            text={`${f.n.toLocaleString()}${i ? ` · ${Math.round((100 * f.n) / fmax)}%` : ""}`} />)}
          {print && <p className="small muted">{t("ops.funnel_note")}</p>}
        </Card>
        <Card title={t("ops.top_questions")} tip={t("ops.top_questions_tip")}>
          <table className="table"><tbody>
            {d.top_questions.map((q) => <tr key={q.question}><td>{q.question}</td><td className="num">{q.n}</td></tr>)}
          </tbody></table>
        </Card>
        <Card title={t("ops.attention")} className="major" tip={t("ops.attention_tip")}>
          <button className="attn" onClick={() => navigate("/platform/knowledge_gaps")}><span className="cal-dot bad" />{t("ops.attn_gaps", { n: String(d.attention.gaps) })}<i className="ti ti-chevron-right" aria-hidden="true" /></button>
          <button className="attn" onClick={() => navigate("/platform/feedback_tickets")}><span className="cal-dot bad" />{t("ops.attn_tickets", { n: String(d.attention.tickets) })}<i className="ti ti-chevron-right" aria-hidden="true" /></button>
          {d.attention.pending.map((p) => (
            <button key={p.request_id} className="attn" onClick={() => navigate(`/platform/request?id=${p.request_id}`)}><span className="cal-dot info" />{t("ops.attn_pending", { id: p.request_id, date: p.effective })}<i className="ti ti-chevron-right" aria-hidden="true" /></button>
          ))}
          <button className="attn" onClick={() => navigate("/platform/quality_report")}><span className="cal-dot info" />{t("ops.attn_sampling")}<i className="ti ti-chevron-right" aria-hidden="true" /></button>
        </Card>
      </div>
      <div className="page-foot">{t("ops.simulated_note", { date: d.simulated_before })}</div>
  </>);
  return (
    <div className="page wide dash">
      <div className="page-head"><h2>{t("menu.adoption_dashboard")}</h2>
        <span className="mtag grey" data-tip={t("ops.scope", { date: d.go_live })}><i className="ti ti-calendar" aria-hidden="true" />{period}</span>
        <span className="grow" />
        <ExportReport me={me} title={t("menu.adoption_dashboard")} period={period} asOf={d.today} body={() => body(true)} />
      </div>
      {body(false)}
    </div>
  );
}

type Quality = {
  evaluation: { run_date: string; questions: number; passed: number; retrieval_hit_rate: number; citation_hit_rate: number; fact_recall: number;
    leaks: number; by_category: Record<string, string>; answer_model: string };
  feedback: { useful: number; wrong: number; answers: number; participation: number | null; useful_rate: number | null };
  sampling: { items: { turn_id: number; question: string; points: string[] | null; refused: boolean; km_review: string | null }[]; reviewed: number; verdicts: Record<string, number> };
};

export function QualityReport({ me }: { me: Me }) {
  const { t, enumLabel } = useI18n();
  const [q, setQ] = useState<Quality | null>(null);
  const load = () => api<Quality>("/api/platform/ops/quality").then(setQ);
  useEffect(() => { load(); }, []);
  if (!q) return <div className="page" />;
  const e = q.evaluation;
  const km = me.account.party === "KM";
  const mark = (id: number, v: string) => api(`/api/platform/ops/quality/review/${id}`, { method: "POST", body: JSON.stringify({ verdict: v }) }).then(load);
  const period = t("ops.quality_period", { date: e.run_date });
  const kpis = (print: boolean) => (
      <div className="dash-kpis">
        {([["ops.eval_pass", `${e.passed} / ${e.questions}`, e.run_date, "ops.eval_def", ""],
          ["ops.citation_hit", `${Math.round(e.citation_hit_rate * 100)}%`, t("ops.eval_set"), "ops.citation_def", ""],
          ["ops.fact_recall", `${Math.round(e.fact_recall * 100)}%`, t("ops.eval_set"), "ops.recall_def", ""],
          ["ops.leaks", String(e.leaks), t("ops.leaks_sub"), "ops.leaks_def", e.leaks ? "bad" : "ok"],
          ["ops.useful_rate", q.feedback.useful_rate !== null ? `${q.feedback.useful_rate}%` : "—", t("ops.participation", { n: String(q.feedback.participation ?? 0) }), "ops.useful_def", ""],
        ] as [string, string, string, string, string][]).map(([k, v, sub, def, tone]) => (
          <div key={k} className={`kpi ${tone}`} data-tip={print ? undefined : t(def)}><span className="small muted">{t(k)} {!print && <i className="ti ti-info-circle" aria-hidden="true" />}</span>
            <b>{v}</b><span className="small muted">{sub}</span>{print && <span className="small muted">{t(def)}</span>}</div>))}
      </div>);
  const categories = (
    <section className="dash-card"><h3><span className="has-tip" data-tip={t("ops.by_category_tip")}>{t("ops.by_category")}</span></h3>
      {Object.entries(e.by_category).map(([c, v]) => { const [a, b] = v.split("/").map(Number); return <Bar key={c} label={t(`eval.${c}`)} n={a} max={b} text={v} tone={a < b ? "bad" : ""} />; })}
      <p className="small muted">{t("ops.eval_model", { m: e.answer_model })}</p>
    </section>);
  const verdicts = ["CORRECT", "PARTIAL", "WRONG"];
  return (
    <div className="page wide">
      <div className="page-head"><h2>{t("menu.quality_report")}</h2>
        <span className="mtag grey" data-tip={t("ops.quality_period_tip")}><i className="ti ti-calendar" aria-hidden="true" />{period}</span>
        <span className="grow" />
        <ExportReport me={me} title={t("menu.quality_report")} period={period} asOf={e.run_date} body={() => (<>
          {kpis(true)}
          <div className="dash-grid two">{categories}
            <section className="dash-card"><h3>{t("ops.sampling")}</h3>
              {verdicts.map((v) => <Bar key={v} label={enumLabel("review_verdict", v)} n={q.sampling.verdicts[v] || 0} max={Math.max(1, q.sampling.reviewed)}
                text={String(q.sampling.verdicts[v] || 0)} tone={v === "WRONG" ? "bad" : ""} />)}
              <p className="small muted">{t("ops.sampling_sub", { n: String(q.sampling.reviewed), m: String(q.sampling.items.length) })}</p>
            </section></div></>)} />
      </div>
      {kpis(false)}
      <EvalSets km={km} />
      <div className="dash-grid two">
        {categories}
        <section className="dash-card"><h3><span className="has-tip" data-tip={t("ops.sampling_tip")}>{t("ops.sampling")}</span> <span className="small muted">{t("ops.sampling_sub", { n: String(q.sampling.reviewed), m: String(q.sampling.items.length) })}</span></h3>
          {q.sampling.items.map((s) => (
            <div key={s.turn_id} className="sample">
              <div className="small"><b>{s.question}</b></div>
              <div className="small muted sample-a">{s.refused ? t("ask.refused") : plain(s.points).slice(0, 160) + (plain(s.points).length > 160 ? "…" : "")}</div>
              <div className="sample-v">
                {["CORRECT", "PARTIAL", "WRONG"].map((v) => (
                  <button key={v} disabled={!km} className={`chip small ${s.km_review === v ? (v === "CORRECT" ? "ok-on" : v === "WRONG" ? "bad-on" : "warn-on") : ""}`}
                    onClick={() => mark(s.turn_id, v)}>{enumLabel("review_verdict", v)}</button>
                ))}
              </div>
            </div>
          ))}
        </section>
      </div>
    </div>
  );
}

type Gap = { key: string; question: string; count: number; turns: number[]; last: string; source: string };
type Ticket = { turn_id: number; question: string; feedback_note: string | null; created_at: string; points: string[] | null; account_id: string;
  status: string | null; action: string | null; note: string | null; request_id: string | null; done_by: string | null; done_at: string | null;
  request_stage: string | null };

function Dispose({ kind, id, question, onDone, km }: { kind: string; id: string; question: string; onDone: () => void; km: boolean }) {
  const { t, enumLabel, lang } = useI18n();
  const [open, setOpen] = useState(false);
  const [action, setAction] = useState("TO_FAQ");
  const [note, setNote] = useState("");
  const [asset, setAsset] = useState("");
  const [assets, setAssets] = useState<{ asset_id: string; title_en: string; title_zh: string | null }[]>([]);
  useEffect(() => {
    if (!open || assets.length) return;
    api<{ items: { asset_id: string; title_en: string; title_zh: string | null }[] }>("/api/platform/assets").then((x) => {
      const m = new Map<string, (typeof x.items)[number]>();
      x.items.filter((a) => a.asset_id.startsWith("INT-")).forEach((a) => m.set(a.asset_id, a));
      setAssets([...m.values()]);
    }).catch(() => undefined);
  }, [open]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (!km) return null;
  if (!open) return <div className="row-end"><button className="chip" onClick={() => setOpen(true)}><i className="ti ti-checklist" aria-hidden="true" />{t("ops.dispose")}</button></div>;
  return (
    <div className="why-box column">
      <select className="input" value={action} onChange={(e) => setAction(e.target.value)}>
        {["TO_FAQ", "ASK_VALUE_STREAM", "ADD_TERM", "FIX_INDEX", "NO_ACTION"].map((a) => <option key={a} value={a}>{enumLabel("ops_action", a)}</option>)}
      </select>
      {action === "ASK_VALUE_STREAM" && <>
        <select className="input" value={asset} onChange={(e) => setAsset(e.target.value)}>
          <option value="">{t("ops.ask_vs_new")}</option>
          {assets.map((a) => <option key={a.asset_id} value={a.asset_id}>{t("ops.ask_vs_revise", { title: (lang === "zh" && a.title_zh) || a.title_en })}</option>)}
        </select>
        <span className="small muted">{t("ops.ask_vs_hint")}</span>
      </>}
      <input className="input" placeholder={t("ops.dispose_note")} value={note} onChange={(e) => setNote(e.target.value)} />
      <div className="row-end"><button className="chip" onClick={() => setOpen(false)}>{t("button.cancel")}</button>
        <button className="chip primary" onClick={() => api(`/api/platform/ops/${kind}/${id}`, { method: "POST",
          body: JSON.stringify({ action, note, question, asset_id: action === "ASK_VALUE_STREAM" && asset ? asset : null }) }).then(onDone)}>{t("button.confirm")}</button></div>
    </div>
  );
}

/** Disposal record: what was decided, by whom and when, the linked request with its stage, and a reopen for corrections. */
function Disposed({ kind, id, action, note, by, at, requestId, requestStage, km, onDone }: {
  kind: string; id: string; action: string; note: string | null; by: string | null; at: string; requestId: string | null;
  requestStage: string | null; km: boolean; onDone: () => void;
}) {
  const { t, enumLabel, accountName } = useI18n();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  return (
    <div className="disposed">
      <div className="small"><span className="mtag ok">{enumLabel("ops_action", action)}</span>
        {note && <span>{note}</span>}
        <span className="muted">{by ? accountName(by) : ""} · {at.slice(0, 10)}</span>
        {requestId && <Link className="req-link" to={`/platform/request?id=${requestId}`} data-tip={t("ops.request_link_tip")}>
          <i className="ti ti-file-plus" aria-hidden="true" /><span className="mono">{requestId}</span>
          {requestStage && <span className="mtag info">{enumLabel("workflow_stage", requestStage)}</span>}</Link>}
        <span className="grow" />
        {km && !open && <button className="link-btn small" data-tip={t("ops.reopen_tip")} onClick={() => setOpen(true)}>
          <i className="ti ti-arrow-back-up" aria-hidden="true" />{t("ops.reopen")}</button>}
      </div>
      {open && <div className="why-box">
        <input className="input" autoFocus placeholder={t("ops.reopen_reason")} value={reason} onChange={(e) => setReason(e.target.value)} />
        <button className="chip" onClick={() => setOpen(false)}>{t("button.cancel")}</button>
        <button className="chip primary" disabled={!reason.trim()} onClick={() => api(`/api/platform/ops/${kind}/${id}/reopen`,
          { method: "POST", body: JSON.stringify({ reason }) }).then(onDone)}>{t("button.confirm")}</button>
      </div>}
    </div>
  );
}

/** Open / Done cards that filter the list below. */
function OpsCards({ open, done, on, set }: { open: number; done: number; on: string; set: (x: string) => void }) {
  const { t, enumLabel } = useI18n();
  return (
    <div className="kpi-row">
      {([["OPEN", open, "bad"], ["DONE", done, "ok"]] as [string, number, string][]).map(([k, n, tone]) => (
        <button key={k} className={`kpi link ${n ? tone : "zero"} ${on === k ? "selected" : ""}`} data-tip={t(`ops.card_${k.toLowerCase()}_def`)}
          onClick={() => set(on === k ? "" : k)}>
          <span className="small muted">{enumLabel("ops_status", k)}</span><b>{n}</b>
        </button>))}
    </div>
  );
}

type DoneGap = { item_key: string; action: string; question: string | null; note: string | null; request_id: string | null;
  request_stage: string | null; account_id: string | null; updated_at: string };

export function KnowledgeGaps({ me }: { me: Me }) {
  const { t, enumLabel } = useI18n();
  const [d, setD] = useState<{ open: Gap[]; done: DoneGap[] } | null>(null);
  const [on, setOn] = useState("");
  const load = () => api<typeof d>("/api/platform/ops/gaps").then(setD);
  useEffect(() => { load(); }, []);
  if (!d) return <div className="page" />;
  const km = me.account.party === "KM";
  return (
    <div className="page">
      <div className="page-head"><h2>{t("menu.knowledge_gaps")}</h2><i className="ti ti-info-circle muted head-tip" data-tip={t("ops.gaps_def")} aria-hidden="true" /></div>
      <OpsCards open={d.open.length} done={d.done.length} on={on} set={setOn} />
      {on !== "DONE" && <>
        <div className="list-head"><b>{enumLabel("ops_status", "OPEN")}</b><span className="muted">{d.open.length}</span>
          {on && <button className="link-btn small" onClick={() => setOn("")}>{t("request.show_all")}</button>}</div>
        {d.open.length === 0 && <p className="muted">{t("request.none")}</p>}
        {d.open.map((g) => (
          <div key={g.key} className="query-card">
            <div className="req-title">{g.question}{g.count > 1 && <span className="mtag bad" data-tip={t("ops.asked_times_tip")}>{t("ops.asked_times", { n: String(g.count) })}</span>}
              <span className="mtag info" data-tip={t(`ops.src_${g.source}_tip`)}>{t(`ops.src_${g.source}`)}</span></div>
            <div className="id-row small muted"><span>{g.key}</span><span>{t("ops.last_asked", { date: g.last.slice(0, 10) })}</span></div>
            <Dispose kind="gap" id={g.key} question={g.question} onDone={load} km={km} />
          </div>
        ))}
      </>}
      {on !== "OPEN" && d.done.length > 0 && <>
        <div className="list-head"><b>{enumLabel("ops_status", "DONE")}</b><span className="muted">{d.done.length}</span>
          {on && <button className="link-btn small" onClick={() => setOn("")}>{t("request.show_all")}</button>}</div>
        {d.done.map((x) => (
          <div key={x.item_key} className="query-card done">
            <div className="req-title">{x.question}</div>
            <Disposed kind="gap" id={x.item_key} action={x.action} note={x.note} by={x.account_id} at={x.updated_at} requestId={x.request_id}
              requestStage={x.request_stage} km={km} onDone={load} />
          </div>))}
      </>}
    </div>
  );
}

export function FeedbackTickets({ me }: { me: Me }) {
  const { t, enumLabel, accountName } = useI18n();
  const [rows, setRows] = useState<Ticket[]>([]);
  const [on, setOn] = useState("");
  const load = () => api<Ticket[]>("/api/platform/ops/tickets").then(setRows);
  useEffect(() => { load(); }, []);
  const km = me.account.party === "KM";
  const open = rows.filter((r) => r.status !== "DONE");
  const list = on === "OPEN" ? open : on === "DONE" ? rows.filter((r) => r.status === "DONE") : rows;
  return (
    <div className="page">
      <div className="page-head"><h2>{t("menu.feedback_tickets")}</h2><i className="ti ti-info-circle muted head-tip" data-tip={t("ops.tickets_def")} aria-hidden="true" /></div>
      <OpsCards open={open.length} done={rows.length - open.length} on={on} set={setOn} />
      <div className="list-head"><b>{on ? enumLabel("ops_status", on) : t("request.filter_all")}</b><span className="muted">{list.length}</span>
        {on && <button className="link-btn small" onClick={() => setOn("")}>{t("request.show_all")}</button>}</div>
      {list.length === 0 && <p className="muted">{t("request.none")}</p>}
      {list.map((r) => (
        <div key={r.turn_id} className={`query-card ${r.status === "DONE" ? "done" : ""}`}>
          <div className="req-title"><span className={`mtag ${r.status === "DONE" ? "ok" : "bad"}`}>{enumLabel("ops_status", r.status || "OPEN")}</span>{r.question}</div>
          <div className="id-row small muted"><span>{accountName(r.account_id)}</span><span>{r.created_at.slice(0, 10)}</span></div>
          <div className="small sample-a" data-tip={t("ops.answer_given")}>{plain(r.points)}</div>
          {r.feedback_note && <p className="small fb-note" data-tip={t("ops.user_note")}><i className="ti ti-flag" aria-hidden="true" /> {r.feedback_note}</p>}
          {r.status === "DONE" ? <Disposed kind="ticket" id={String(r.turn_id)} action={r.action || ""} note={r.note} by={r.done_by} at={r.done_at || r.created_at}
            requestId={r.request_id} requestStage={r.request_stage} km={km} onDone={load} />
            : <Dispose kind="ticket" id={String(r.turn_id)} question={r.question} onDone={load} km={km} />}
        </div>
      ))}
    </div>
  );
}

type Ready = { version_id: string; asset_id: string; title_en: string; title_zh: string | null; version_number: string; lifecycle_status: string;
  source_type: string; owner_dept: string; checks: Record<string, boolean>; detail: Record<string, Record<string, unknown>>;
  conclusion: string; passed: number };
type ReadyData = { assessed_on: string; checks: { key: string; blocking: boolean }[]; items: Ready[] };
const CONCLUSION_TONE: Record<string, string> = { READY: "ok", CONDITIONAL: "warn", NOT_READY: "bad" };

/** Readiness of each source in force: blocking checks decide whether it may be used, advisory checks only lower quality.
 *  Cards and column headers filter the list; every mark explains itself on hover. */
export function Readiness({ me }: { me: Me }) {
  const { t, lang, enumLabel, field } = useI18n();
  const navigate = useNavigate();
  const [d, setD] = useState<ReadyData | null>(null);
  const [only, setOnly] = useState<string>("");      // a conclusion or "chk:<key>"
  useEffect(() => { api<ReadyData>("/api/platform/ops/readiness").then(setD); }, []);
  if (!d) return <div className="page" />;
  const keys = d.checks.map((c) => c.key);
  const blocking = new Set(d.checks.filter((c) => c.blocking).map((c) => c.key));
  const count = (c: string) => d.items.filter((r) => r.conclusion === c).length;
  const list = only.startsWith("chk:") ? d.items.filter((r) => !r.checks[only.slice(4)]) : only ? d.items.filter((r) => r.conclusion === only) : d.items;
  const title = (r: Ready) => (lang === "zh" && r.title_zh) || r.title_en;
  const why = (r: Ready, k: string): string => {
    const x = r.detail[k];
    const ok = r.checks[k];
    switch (k) {
      case "metadata": return ok ? t("ready.d_metadata_ok") : t("ready.d_metadata_bad", { f: (x.missing as string[]).map((c) => field(c)).join(t("punct.list_sep")) });
      case "ownership": return t("ready.d_ownership", { o: enumLabel("department", String(x.owner || "")), s: enumLabel("department", String(x.steward || "")) });
      case "licence": return t("ready.d_licence", { r: enumLabel("licence_review_status", String(x.review)), a: enumLabel("yes_no_conditional", String(x.ai_use)) });
      case "review_current": return x.next ? t(ok ? "ready.d_review_ok" : "ready.d_review_bad", { date: String(x.next) }) : t("ready.d_review_none");
      case "extraction": return x.quality ? t("ready.d_extraction", { q: enumLabel("extraction_quality", String(x.quality)) }) : t("ready.d_extraction_none");
      case "indexed": return r.lifecycle_status === "PENDING_EFFECTIVE" && x.status !== "PRODUCTION" ? t("ready.d_indexed_pending") : t("ready.d_indexed", { s: enumLabel("index_status", String(x.status)) });
      case "single_version": return ok ? t("ready.d_single_ok") : t("ready.d_single_bad", { n: String(x.clashes) });
      default: return r.asset_id.startsWith("EXT-") ? t("ready.d_terms_ext") : ok ? t("ready.d_terms_ok", { n: String(x.n) }) : t("ready.d_terms_bad");
    }
  };
  const verdict = (r: Ready) => {
    const fails = keys.filter((k) => !r.checks[k]).map((k) => t(`ops.chk_${k}`)).join(t("punct.list_sep"));
    return fails ? t("ready.fails", { f: fails }) : t("ready.all_pass");
  };
  const head = (k: string) => (
    <th key={k} className={`center nowrap clickable ${only === `chk:${k}` ? "on" : ""}`} data-tip={`${t(`ops.chk_${k}_def`)}${t("punct.list_sep")}${t(blocking.has(k) ? "ready.blocking" : "ready.advisory")}`}
      onClick={() => setOnly(only === `chk:${k}` ? "" : `chk:${k}`)}>
      {t(`ops.chk_${k}`)}{!blocking.has(k) && <sup className="muted">{t("ready.advisory_mark")}</sup>}</th>
  );
  const table = (print: boolean) => (
    <table className="table ready-table">
      <thead><tr><th>{t("ops.source_col")}</th>{keys.map((k) => print ? <th key={k} className="center">{t(`ops.chk_${k}`)}</th> : head(k))}
        <th className="nowrap">{t("ready.conclusion")}</th></tr></thead>
      <tbody>
        {list.map((r) => (
          <tr key={r.version_id} className={print ? "" : "clickable"} onClick={print ? undefined : () => navigate(`/platform/asset_catalogue?q=${encodeURIComponent(r.asset_id)}`)}>
            <td>{title(r)}<div className="small muted mono">{r.asset_id} v{r.version_number}</div></td>
            {keys.map((k) => (
              <td key={k} className="center" data-tip={print ? undefined : why(r, k)}>
                {r.checks[k] ? <i className="ti ti-circle-check ok-text" aria-hidden="true" />
                  : <i className={`ti ti-${blocking.has(k) ? "circle-x bad-text" : "alert-triangle warn-text"}`} aria-hidden="true" />}
                {print && !r.checks[k] && <div className="small">{why(r, k)}</div>}
              </td>))}
            <td data-tip={print ? undefined : verdict(r)}><span className={`mtag ${CONCLUSION_TONE[r.conclusion]}`}>{enumLabel("readiness_conclusion", r.conclusion)}</span>
              <div className="small muted">{t("ready.passed", { n: String(r.passed), m: String(keys.length) })}</div></td>
          </tr>))}
      </tbody>
    </table>
  );
  const cards = ["READY", "CONDITIONAL", "NOT_READY"];
  return (
    <div className="page wide">
      <div className="page-head"><h2>{t("menu.readiness_assessment")}</h2>
        <span className="mtag grey" data-tip={t("ready.as_of_tip")}>{t("ready.as_of", { date: d.assessed_on })}</span><span className="grow" />
        <ExportReport me={me} title={t("menu.readiness_assessment")} period={t("ready.as_of", { date: d.assessed_on })} asOf={d.assessed_on} body={() => (<>
          <div className="kpi-row">{cards.map((c) => <div key={c} className={`kpi ${CONCLUSION_TONE[c]}`}><span className="small muted">{enumLabel("readiness_conclusion", c)}</span><b>{count(c)}</b></div>)}</div>
          <h3>{t("ready.method")}</h3>
          <table className="table"><tbody>{d.checks.map((c) => <tr key={c.key}><td className="nowrap"><b>{t(`ops.chk_${c.key}`)}</b></td><td>{t(`ops.chk_${c.key}_def`)}</td><td className="nowrap">{t(c.blocking ? "ready.blocking" : "ready.advisory")}</td></tr>)}</tbody></table>
          <h3>{t("ready.results")}</h3>{table(true)}</>)} />
      </div>
      <div className="kpi-row">
        {cards.map((c) => (
          <button key={c} className={`kpi link ${count(c) ? CONCLUSION_TONE[c] : "zero"} ${only === c ? "selected" : ""}`} data-tip={t(`ready.card_${c.toLowerCase()}_def`)}
            onClick={() => setOnly(only === c ? "" : c)}>
            <span className="small muted">{enumLabel("readiness_conclusion", c)}</span><b>{count(c)}</b>
          </button>))}
      </div>
      <div className="list-head">
        <b>{only.startsWith("chk:") ? t("ready.failing", { c: t(`ops.chk_${only.slice(4)}`) }) : only ? enumLabel("readiness_conclusion", only) : t("request.filter_all")}</b>
        <span className="muted">{list.length}</span>
        {only && <button className="link-btn small" onClick={() => setOnly("")}>{t("request.show_all")}</button>}
        <span className="grow" />
        <span className="legend-row small">
          <span><i className="ti ti-circle-check ok-text" aria-hidden="true" />{t("ready.legend_pass")}</span>
          <span><i className="ti ti-circle-x bad-text" aria-hidden="true" />{t("ready.legend_block")}</span>
          <span><i className="ti ti-alert-triangle warn-text" aria-hidden="true" />{t("ready.legend_advise")}</span>
        </span>
      </div>
      {list.length === 0 ? <p className="muted">{t("request.none")}</p> : table(false)}
    </div>
  );
}


type EvalSet = { eval_version: string; status: string; questions: number; categories: Record<string, number>; uploaded_by: string | null; uploaded_at: string };

/** Evaluation set versions: Knowledge Management downloads the template, uploads a new version (checked first) and puts it in use. */
function EvalSets({ km }: { km: boolean }) {
  const { t, enumLabel, accountName } = useI18n();
  const [rows, setRows] = useState<EvalSet[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; problems: { row: number; problem: string }[] } | null>(null);
  const load = () => api<EvalSet[]>("/api/platform/ops/eval-sets").then(setRows);
  useEffect(() => { load(); }, []);
  const download = () => fetch("/api/platform/ops/eval-sets/template.csv", { headers: { Authorization: `Bearer ${session.get()}` } })
    .then((r) => r.blob()).then((b) => { const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = "eval_set_template.csv"; a.click(); });
  const upload = (f: File) => {
    const version = f.name.replace(/\.[^.]+$/, "").replace(/[^\w.-]/g, "").slice(0, 30) || "new";
    fetch(`/api/platform/ops/eval-sets?version=${encodeURIComponent(version)}`, { method: "POST", body: f, headers: { Authorization: `Bearer ${session.get()}` } })
      .then((r) => r.json()).then((r) => { setMsg({ ok: r.ok, problems: r.problems || [],
        text: r.ok ? t("evalset.check_ok", { n: String(r.questions) }) : t("evalset.check_failed", { n: String((r.problems || []).length) }) }); load(); });
  };
  return (
    <section className="dash-card evalsets">
      <h3>{t("evalset.title")}<span className="grow" />
        {km && <><button className="chip" onClick={download}><i className="ti ti-download" aria-hidden="true" />{t("evalset.template")}</button>
          <label className="chip primary"><i className="ti ti-upload" aria-hidden="true" />{t("evalset.upload")}
            <input type="file" accept=".csv,.yaml,.yml" hidden onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} /></label></>}</h3>
      <p className="small muted">{t("evalset.intro")}</p>
      {msg && <div className={`small ${msg.ok ? "ok-text" : "bad-text"}`}>{msg.text}
        {msg.problems.slice(0, 8).map((p, i) => <div key={i} className="mono">#{p.row} {p.problem}</div>)}</div>}
      <table className="table"><thead><tr><th>{t("evalset.version")}</th><th>{t("tech.status")}</th><th className="num">{t("evalset.questions")}</th>
        <th>{t("evalset.categories")}</th><th>{t("evalset.uploaded")}</th><th /></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.eval_version}><td className="mono">v{r.eval_version}</td>
            <td><span className={`mtag ${r.status === "ACTIVE" ? "ok" : r.status === "CANDIDATE" ? "info" : "grey"}`}>{enumLabel("eval_set_status", r.status)}</span></td>
            <td className="num">{r.questions}</td><td className="small muted">{Object.keys(r.categories).length}</td>
            <td className="small">{r.uploaded_by ? accountName(r.uploaded_by) : ""} {r.uploaded_at.slice(0, 10)}</td>
            <td>{km && r.status !== "ACTIVE" && <button className="chip" onClick={() => api(`/api/platform/ops/eval-sets/${r.eval_version}/activate`, { method: "POST" }).then(load)}>{t("evalset.activate")}</button>}</td></tr>))}</tbody></table>
    </section>
  );
}
