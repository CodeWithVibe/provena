// Policy updates, my consultations, my favourites and all history.
import { useEffect, useState } from "react";
import { api } from "../api";
import { useI18n } from "../i18n";
import { DocName, MoreMenu, StarOn, useToast } from "./Common";
import { MetaRows } from "./MetaRows";
import type { Conversation, Turn } from "./types";

type Update = {
  version_id: string; asset_id: string; title_en: string; title_zh: string | null; version_number: string; asset_type: string;
  region: string[]; classification: string; source_type: string; lifecycle_status: string; effective_date: string;
  expiry_date: string | null; withdrawal_date: string | null; supersedes: string | null; owner_dept: string; update_kind: string;
  changes: { clause_no: string; change: string; summary_en: string; summary_zh: string }[];
  related_questions: { turn_id: number; conversation_id: string; question: string }[];
};
const DOT: Record<string, string> = { EFFECTIVE: "ok", PENDING_EFFECTIVE: "info", WITHDRAWN: "bad", EXPIRED: "bad" };

export function PolicyUpdates({ onReask, onPick, picked }: {
  onReask: (q: string) => void; onPick: (versionId: string, clause: string) => void; picked: { version_id: string; clause: string } | null;
}) {
  const { t, lang, enumLabel } = useI18n();
  const [items, setItems] = useState<Update[] | null>(null);
  useEffect(() => { api<Update[]>("/api/assistant/policy-updates").then(setItems).catch(() => setItems([])); }, []);
  if (!items) return <div className="boot" />;
  const when = (u: Update) =>
    u.update_kind === "WITHDRAWN" ? t("updates.withdrawn_on", { date: u.withdrawal_date! })
      : u.update_kind === "EXPIRED" ? t("updates.expired_on", { date: u.expiry_date! })
        : t("updates.effective_on", { date: u.effective_date });
  return (
    <div className="page">
      <h2>{t("menu.policy_updates")}</h2>
      {items.length === 0 && <p className="muted">{t("updates.empty")}</p>}
      {items.map((u) => (
        <article key={u.version_id} className="update-card">
          <div className="update-title">
            <span className={`sdot ${DOT[u.update_kind] || ""}`} />
            <span className="mtag">{enumLabel("asset_type", u.asset_type)}</span>
            <DocName d={u} />
            <span className={`mtag date-tag ${DOT[u.update_kind] || ""}`}><i className="ti ti-calendar" aria-hidden="true" />{when(u)}</span>
          </div>
          <MetaRows s={{ ...u, lifecycle_status: u.update_kind === "EXPIRED" ? "EXPIRED" : u.lifecycle_status }} rows={2} />
          {u.changes.length > 0 && (
            <div className="changes">
              <div className="small muted">{t("updates.changes")}</div>
              {u.changes.map((c) => (
                <div key={c.clause_no} className={`change ${c.change} pick ${picked?.version_id === u.version_id && picked.clause === c.clause_no ? "on" : ""}`}
                  onClick={() => onPick(u.version_id, c.clause_no)}>
                  <span className="mtag">{enumLabel("change_marker", c.change)}</span>
                  <span className="small">{t("doc.clause", { n: c.clause_no })}</span>
                  <span className="grow-text">{lang === "zh" && c.summary_zh ? c.summary_zh : c.summary_en}</span>
                  <span className="hover-hint">{t("updates.click_detail")}</span>
                </div>
              ))}
            </div>
          )}
          {u.related_questions.length > 0 && (
            <div className="related-box">
              <div><i className="ti ti-info-circle" aria-hidden="true" />{t("updates.related", { n: String(u.related_questions.length) })}</div>
              {u.related_questions.map((r) => (
                <div key={r.turn_id} className="related-q">
                  <span>{r.question}</span>
                  <button className="chip" onClick={() => onReask(r.question)}><i className="ti ti-refresh" aria-hidden="true" />{t("updates.reask")}</button>
                </div>
              ))}
            </div>
          )}
        </article>
      ))}
    </div>
  );
}

type Consultation = { consultation_id: string; type: string; status: string; question: string; handler_dept: string; created_at: string; reply: string | null };

export function MyConsultations() {
  const { t, enumLabel } = useI18n();
  const [items, setItems] = useState<Consultation[] | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [confirm, setConfirm] = useState<string | null>(null);
  const [toast, showToast] = useToast();
  const load = () => api<Consultation[]>("/api/assistant/consultations").then(setItems).catch(() => setItems([]));
  useEffect(() => { load(); }, []);
  const act = (id: string, action: string, question?: string) =>
    api(`/api/assistant/consultations/${id}`, { method: "PATCH", body: JSON.stringify({ action, question }) })
      .then(() => { setEditing(null); setConfirm(null); load(); }).catch(() => undefined);
  const copy = (c: Consultation) => { navigator.clipboard?.writeText(c.question); showToast(t("ask.copied")); };
  if (!items) return <div className="boot" />;
  return (
    <div className="page">
      <h2>{t("menu.my_consultations")}</h2>
      {items.length === 0 && <p className="muted">{t("consultations.empty")}</p>}
      {items.map((c) => (
        <article key={c.consultation_id} className="update-card">
          <div className="update-title">
            <span className="mtag">{enumLabel("consultation_type", c.type)}</span>
            {editing === c.consultation_id ? (
              <input className="input grow-input" value={text} onChange={(e) => setText(e.target.value)} autoFocus />
            ) : <strong className="grow-text">{c.question}</strong>}
            <span className={`mtag ${c.status === "DRAFT" ? "" : c.status === "SUBMITTED" ? "info" : "ok"}`}>{enumLabel("consultation_status", c.status)}</span>
            <MoreMenu>{(close) => (
              <>
                {c.status === "DRAFT" && <button className="mi" onClick={() => { close(); setEditing(c.consultation_id); setText(c.question); }}><i className="ti ti-pencil" aria-hidden="true" />{t("consult.edit")}</button>}
                {c.status === "DRAFT" && <button className="mi" onClick={() => { close(); act(c.consultation_id, "submit"); }}><i className="ti ti-send" aria-hidden="true" />{t("button.submit")}</button>}
                {c.status === "SUBMITTED" && <button className="mi" onClick={() => { close(); act(c.consultation_id, "withdraw"); }}><i className="ti ti-arrow-back-up" aria-hidden="true" />{t("consult.withdraw")}</button>}
                <button className="mi" onClick={() => { close(); copy(c); }}><i className="ti ti-copy" aria-hidden="true" />{t("consult.copy")}</button>
                {c.status === "DRAFT" && <button className="mi danger" onClick={() => { close(); setConfirm(c.consultation_id); }}><i className="ti ti-trash" aria-hidden="true" />{t("history.delete")}</button>}
              </>
            )}</MoreMenu>
          </div>
          <div className="meta-2">
            <span>{c.consultation_id}</span><span>{t("consult.handler")} {enumLabel("department", c.handler_dept)}</span>
            <span>{c.created_at.slice(0, 10)}</span>
          </div>
          {editing === c.consultation_id && (
            <div className="row-end">
              <button className="chip" onClick={() => setEditing(null)}>{t("button.cancel")}</button>
              <button className="chip primary" disabled={!text.trim()} onClick={() => act(c.consultation_id, "edit", text)}>{t("consult.save")}</button>
            </div>
          )}
          {confirm === c.consultation_id && (
            <div className="confirm-box">
              <span>{t("consult.delete_confirm")}</span>
              <button className="chip" onClick={() => setConfirm(null)}>{t("button.cancel")}</button>
              <button className="chip danger" onClick={() => act(c.consultation_id, "delete")}>{t("history.delete")}</button>
            </div>
          )}
          {c.reply && <p><strong>{t("consult.reply")}{t("punct.colon")}</strong>{c.reply}</p>}
        </article>
      ))}
      {toast}
    </div>
  );
}

const plain = (s: string) => s.replace(/\s*\[[SC]?\d+\]/g, "").replace(/\*\*/g, "");

export function Favourites({ onOpen }: { onOpen: (x: Turn, consult?: boolean) => void }) {
  const { t } = useI18n();
  const [items, setItems] = useState<Turn[] | null>(null);
  const [toast, showToast] = useToast();
  const load = () => api<Turn[]>("/api/assistant/favourites").then(setItems).catch(() => setItems([]));
  useEffect(() => { load(); }, []);
  const open = (x: Turn, consult = false) => onOpen(x, consult);
  const copy = (x: Turn) => {
    navigator.clipboard?.writeText([x.question, plain(x.summary), ...x.points.map((p, i) => `${i + 1}. ${plain(p)}`)].join("\n"));
    showToast(t("ask.copied"));
  };
  const remove = (x: Turn) => api(`/api/assistant/turns/${x.turn_id}`, { method: "PATCH", body: JSON.stringify({ starred: false }) })
    .then(() => { showToast(t("favourites.removed")); load(); }).catch(() => undefined);
  if (!items) return <div className="boot" />;
  return (
    <div className="page">
      <h2>{t("menu.my_favourites")}</h2>
      {items.length === 0 && <p className="muted">{t("favourites.empty")}</p>}
      {items.map((x) => (
        <article key={x.turn_id} className="update-card link" onClick={() => open(x)}>
          <div className="update-title"><StarOn /><strong className="grow-text">{x.question}</strong>
            <MoreMenu>{(close) => (
              <>
                <button className="mi" onClick={() => { close(); open(x); }}><i className="ti ti-message" aria-hidden="true" />{t("favourites.open")}</button>
                <button className="mi" onClick={() => { close(); copy(x); }}><i className="ti ti-copy" aria-hidden="true" />{t("favourites.copy")}</button>
                <button className="mi" onClick={() => { close(); open(x, true); }}><i className="ti ti-message-circle" aria-hidden="true" />{t("ask.to_consultation")}</button>
                <button className="mi danger" onClick={() => { close(); remove(x); }}><i className="ti ti-star-off" aria-hidden="true" />{t("favourites.remove")}</button>
              </>
            )}</MoreMenu>
          </div>
          <p className="muted">{plain(x.summary)}</p>
        </article>
      ))}
      {toast}
    </div>
  );
}

/** All history: the same "more" menu as the sidebar (rename, pin, delete), with a search box. */
export function AllHistory({ items, row }: { items: Conversation[]; row: (c: Conversation) => React.ReactNode }) {
  const { t } = useI18n();
  const [q, setQ] = useState("");
  const shown = items.filter((c) => c.title.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className="page">
      <h2>{t("menu.history_all")}</h2>
      {items.length > 0 && (
        <div className="search-row"><i className="ti ti-search" aria-hidden="true" />
          <input className="input" placeholder={t("history.search")} value={q} onChange={(e) => setQ(e.target.value)} /></div>
      )}
      {items.length === 0 && <p className="muted">{t("history.empty")}</p>}
      {items.length > 0 && shown.length === 0 && <p className="muted">{t("history.none_found")}</p>}
      <div className="history-list">{shown.map(row)}</div>
    </div>
  );
}
