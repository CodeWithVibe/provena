// Audit log: every recorded action, and the basis of every answer (for knowledge management and the tech team).
import { Fragment, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../api";
import { useI18n } from "../i18n";

const ACCOUNTS = ["cb-rm-demo", "ops-cdd-demo", "fcc-vs-demo", "rc-km-demo", "kde-tt-demo"];

type Log = { log_id: number; occurred_at: string; actor_kind: string; actor_account: string | null; actor_component: string | null;
  action: string; object_type: string | null; object_id: string | null; before_value: unknown; after_value: unknown; reason: string | null };
type Src = { ref: string; asset_id: string; title_en: string; title_zh: string | null; version_number: string; clause_no: string | null; page: number };
type Turn = { turn_id: number; created_at: string; account_id: string; question: string; as_of: string; regions: string[]; version_mode: string;
  refused: boolean; feedback: string | null; feedback_note: string | null; outside_access: number; sources: Src[]; notices: string[] };

const time = (s: string) => s.slice(0, 19).replace("T", " ");

/** Before / after values side by side, one row per changed key. */
function Diff({ before, after }: { before: unknown; after: unknown }) {
  const { t, field } = useI18n();
  const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : v == null ? {} : { value: v });
  const b = obj(before), a = obj(after);
  const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])];
  const show = (v: unknown) => (v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));
  const label = (k: string) => { const l = field(k); return l && l !== k ? `${l} (${k})` : k; };
  return (
    <table className="table diff">
      <thead><tr><th>{t("audit.item")}</th><th>{t("audit.before")}</th><th>{t("audit.after")}</th></tr></thead>
      <tbody>{keys.map((k) => (
        <tr key={k} className={show(b[k]) !== show(a[k]) ? "changed" : ""}><td className="small">{label(k)}</td>
          <td className="small mono">{show(b[k])}</td><td className="small mono">{show(a[k])}</td></tr>))}</tbody>
    </table>
  );
}

function csv(rows: (string | number)[][]): void {
  const text = "﻿" + rows.map((r) => r.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  a.download = `audit-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
}

export function AuditLog() {
  const { t, enumLabel, enumValues, accountName, lang, field } = useI18n();
  const [tab, setTab] = useState<"log" | "answers">("log");
  const [params] = useSearchParams();
  const [f, setF] = useState({ account_id: "", action: "", object_type: "", object_id: params.get("object") || "", q: "", date_from: "", date_to: "" });
  const [logs, setLogs] = useState<{ total: number; object_types: string[]; items: Log[] } | null>(null);
  const [turns, setTurns] = useState<Turn[] | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const actions = enumValues("audit_action");

  const query = (g = f) => new URLSearchParams(Object.entries(g).filter(([k, v]) => v && (tab === "log" || !["action", "object_type", "object_id"].includes(k)))).toString();
  const load = (g = f) => tab === "log"
    ? api<{ total: number; object_types: string[]; items: Log[] }>(`/api/platform/audit?${query(g)}`).then(setLogs)
    : api<Turn[]>(`/api/platform/audit/answers?${query(g)}`).then(setTurns);
  useEffect(() => { load(); }, [tab]);   // eslint-disable-line react-hooks/exhaustive-deps
  const trace = (l: Log) => { const g = { ...f, object_type: "", object_id: l.object_id || "" }; setF(g); setOpen(null); load(g); };
  const reset = () => { const g = { account_id: "", action: "", object_type: "", object_id: "", q: "", date_from: "", date_to: "" }; setF(g); load(g); };
  const filtersText = () => [f.account_id && (f.account_id === "SYSTEM" ? t("system.actor") : accountName(f.account_id)), f.action && enumLabel("audit_action", f.action),
    f.object_type && enumLabel("audit_object", f.object_type.toUpperCase()), f.object_id, f.q, (f.date_from || f.date_to) && `${f.date_from}–${f.date_to}`]
    .filter(Boolean).join(" / ") || t("audit.no_filter");

  const who = (l: Log) => l.actor_kind === "SYSTEM"
    ? (l.actor_component ? t("audit.system_with", { c: enumLabel("system_component", l.actor_component.toUpperCase()) }) : t("system.actor"))
    : accountName(l.actor_account || "");
  const ENUM_OF: Record<string, string> = { action: "workflow_action", workflow_stage: "workflow_stage", request_type: "request_type", status: "release_status" };
  const brief = (v: unknown) => {
    if (!v || typeof v !== "object") return "";
    const o = v as Record<string, unknown>;
    if (o.action && o.workflow_stage)      // a workflow step reads as "Approve → Ingestion"
      return `${enumLabel("workflow_action", String(o.action))} → ${enumLabel("workflow_stage", String(o.workflow_stage))}`;
    if (o.request_type && o.workflow_stage)  // a new request reads as "New Version → Submission"
      return `${enumLabel("request_type", String(o.request_type))} → ${enumLabel("workflow_stage", String(o.workflow_stage))}`;
    return Object.entries(o).filter(([k]) => k !== "reason_en").slice(0, 3)
      .map(([k, x]) => `${field(k)}: ${ENUM_OF[k] ? enumLabel(ENUM_OF[k], String(x)) : typeof x === "object" ? JSON.stringify(x) : x}`).join("; ");
  };
  const title = (s: Src) => (lang === "zh" && s.title_zh) || s.title_en;
  const reasonOf = (l: { reason: string | null; after_value: unknown }) =>
    (lang === "en" && ((l.after_value as { reason_en?: string } | null)?.reason_en)) || l.reason || "";
  const basis = (r: Turn) => [enumLabel("version_mode", r.version_mode), r.as_of, r.regions.length ? r.regions.map((x) => enumLabel("region", x)).join(t("punct.list_sep")) : ""]
    .filter(Boolean).join(" / ");

  const meta = [[t("audit.exported_at"), new Date().toISOString().slice(0, 19).replace("T", " ")], [t("audit.filters"), filtersText()], []];
  const exportCsv = () => tab === "log"
    ? csv([...meta, [t("audit.log_id"), t("audit.time"), t("audit.actor"), t("audit.action"), t("audit.object"), t("audit.reason"), t("audit.before"), t("audit.after")],
      ...(logs?.items || []).map((l) => [l.log_id, time(l.occurred_at), who(l), enumLabel("audit_action", l.action),
        `${l.object_type ? enumLabel("audit_object", l.object_type.toUpperCase()) : ""} ${l.object_id || ""}`, reasonOf(l),
        l.before_value ? JSON.stringify(l.before_value) : "", l.after_value ? JSON.stringify(l.after_value) : ""])])
    : csv([...meta, [t("audit.time"), t("audit.actor"), t("audit.question"), t("audit.basis"), t("audit.cited"), t("audit.result")],
      ...(turns || []).map((r) => [time(r.created_at), accountName(r.account_id), r.question, basis(r),
        r.sources.map((s) => `${title(s)} v${s.version_number} ${s.clause_no || ""}`).join("; "),
        r.refused ? t("audit.refused") : t("audit.answered")])]);

  return (
    <div className="page wide">
      <div className="page-head"><h2>{t("menu.audit_log")}</h2>
        <span className="mtag grey" data-tip={t("audit.append_only_tip")}><i className="ti ti-lock" aria-hidden="true" />{t("audit.append_only")}</span>
        <span className="grow" />
        <button className="chip" data-tip={t("audit.export_tip")} onClick={exportCsv}><i className="ti ti-download" aria-hidden="true" /> {t("audit.export")}</button></div>
      <div className="seg" style={{ margin: "8px 0" }}>
        <button className={tab === "log" ? "on" : ""} data-tip={t("audit.tab_log_tip")} onClick={() => setTab("log")}>{t("audit.tab_log")}</button>
        <button className={tab === "answers" ? "on" : ""} data-tip={t("audit.tab_answers_tip")} onClick={() => setTab("answers")}>{t("audit.tab_answers")}</button>
      </div>
      <div className="filter-row wrap">
        <select className="input" value={f.account_id} onChange={(e) => setF({ ...f, account_id: e.target.value })}>
          <option value="">{t("audit.all_accounts")}</option>
          {ACCOUNTS.map((a) => <option key={a} value={a}>{accountName(a)}</option>)}
          {tab === "log" && <option value="SYSTEM">{t("system.actor")}</option>}
        </select>
        {tab === "log" && <select className="input" value={f.action} onChange={(e) => setF({ ...f, action: e.target.value })}>
          <option value="">{t("audit.all_actions")}</option>
          {actions.map((a) => <option key={a} value={a}>{enumLabel("audit_action", a)}</option>)}
        </select>}
        {tab === "log" && <select className="input" value={f.object_type} onChange={(e) => setF({ ...f, object_type: e.target.value })}>
          <option value="">{t("audit.all_objects")}</option>
          {(logs?.object_types || []).map((o) => <option key={o} value={o}>{enumLabel("audit_object", o.toUpperCase())}</option>)}
        </select>}
        <input className="input grow" placeholder={t(tab === "log" ? "audit.search_log" : "audit.search_answers")} value={f.q}
          onChange={(e) => setF({ ...f, q: e.target.value })} onKeyDown={(e) => e.key === "Enter" && load()} />
        <input type="date" className="input" data-tip={t("audit.date_from")} value={f.date_from} onChange={(e) => setF({ ...f, date_from: e.target.value })} />
        <span className="muted">–</span>
        <input type="date" className="input" data-tip={t("audit.date_to")} value={f.date_to} onChange={(e) => setF({ ...f, date_to: e.target.value })} />
        <button className="chip primary" onClick={() => load()}>{t("audit.apply")}</button>
        <button className="link-btn small" onClick={reset}>{t("request.show_all")}</button>
      </div>
      {f.object_id && <div className="list-head"><i className="ti ti-route" aria-hidden="true" /><b>{t("audit.trail_of", { id: f.object_id })}</b>
        <button className="link-btn small" onClick={() => { const g = { ...f, object_id: "" }; setF(g); load(g); }}>{t("audit.clear_trail")}</button></div>}

      {tab === "log" && logs && <>
        <p className="small muted">{t("audit.showing", { n: String(logs.items.length), m: String(logs.total) })}</p>
        <table className="table audit-table">
          <thead><tr><th data-tip={t("audit.log_id_tip")}>{t("audit.log_id")}</th><th>{t("audit.time")}</th><th>{t("audit.actor")}</th><th>{t("audit.action")}</th>
            <th data-tip={t("audit.object_tip")}>{t("audit.object")}</th><th>{t("audit.detail")}</th></tr></thead>
          <tbody>{logs.items.map((l) => (
            <Fragment key={l.log_id}>
              <tr className={`clickable ${open === l.log_id ? "on" : ""}`} onClick={() => setOpen(open === l.log_id ? null : l.log_id)}>
                <td className="mono small muted">#{l.log_id}</td>
                <td className="mono small nowrap">{time(l.occurred_at)}</td>
                <td className="small nowrap">{who(l)}</td>
                <td>{enumLabel("audit_action", l.action)}</td>
                <td className="small">{l.object_type && <span className="muted">{enumLabel("audit_object", l.object_type.toUpperCase())} </span>}
                  {l.object_id && <button className="link-btn mono small" data-tip={t("audit.trail_tip")} onClick={(e) => { e.stopPropagation(); trace(l); }}>{l.object_id}</button>}</td>
                <td className="small muted clip">{reasonOf(l) || brief(l.after_value)}</td>
              </tr>
              {open === l.log_id && <tr><td colSpan={6}><div className="audit-detail">
                <div className="small muted">#{l.log_id} · {time(l.occurred_at)} · {who(l)} · {enumLabel("audit_action", l.action)}</div>
                {l.reason && <div><b>{t("audit.reason")}</b> {reasonOf(l)}</div>}
                {(l.before_value != null || l.after_value != null) && <Diff before={l.before_value} after={l.after_value} />}
                {!l.reason && l.before_value == null && l.after_value == null && <span className="muted">{t("audit.no_detail")}</span>}
              </div></td></tr>}
            </Fragment>))}</tbody>
        </table>
      </>}

      {tab === "answers" && turns && <>
        <table className="table">
          <thead><tr><th>{t("audit.time")}</th><th>{t("audit.actor")}</th><th>{t("audit.question")}</th><th>{t("audit.basis")}</th><th>{t("audit.cited")}</th><th>{t("audit.result")}</th></tr></thead>
          <tbody>{turns.map((r) => (
            <tr key={r.turn_id}>
              <td className="mono small nowrap">{time(r.created_at)}</td>
              <td className="small nowrap">{accountName(r.account_id)}</td>
              <td>{r.question}</td>
              <td className="small nowrap">{basis(r)}</td>
              <td className="small">{r.sources.length ? r.sources.map((s) => (
                <div key={s.ref}><span className="mono muted">[{s.ref}]</span> {title(s)} v{s.version_number}{s.clause_no && <span className="muted"> {t("doc.clause", { n: s.clause_no })}</span>}</div>))
                : <span className="muted">—</span>}</td>
              <td className="small">
                <span className={`mtag ${r.refused ? "warn" : "ok"}`}>{t(r.refused ? "audit.refused" : "audit.answered")}</span>
                {r.outside_access > 0 && <div className="muted">{t("ask.outside_access", { n: String(r.outside_access) })}</div>}
                {r.feedback && <div className={r.feedback === "WRONG" ? "bad-text" : "muted"}>{enumLabel("answer_feedback", r.feedback)}{r.feedback_note && `${t("punct.colon")}${r.feedback_note}`}</div>}
              </td>
            </tr>))}</tbody>
        </table>
      </>}
    </div>
  );
}
