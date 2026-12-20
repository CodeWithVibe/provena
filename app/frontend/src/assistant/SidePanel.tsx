// Side panel content for the assistant: Sources (original with highlight), Terms, Graph, Consult,
// and the old-versus-new comparison opened from Policy Updates.
import { useEffect, useState } from "react";
import { api } from "../api";
import { useI18n } from "../i18n";
import { docText, DocName, DocRef, useOverlay } from "./Common";
import { GraphView } from "./GraphView";
import { MetaRows } from "./MetaRows";
import { CompareView, PdfView } from "./PdfView";
import type { Cite, Term, Turn } from "./types";

/** A consultation draft; "about" is what the user sees as the linked content (a readable name, never a code). */
export type ConsultDraft = { type: string; question: string; related: Record<string, unknown>; about?: { icon: string; text: string } };
type TermChoice = { term_id: string; name_en: string; name_zh: string | null };
/** A clause to show in the Sources tab although the answer did not cite it (from a term, the graph or an update). */
export type ClauseRef = { version_id: string; clause_no: string };

export function OwnerBar({ owner, onConsult, kind, reviewed }: {
  owner?: string; onConsult: () => void; kind: "POLICY_QUERY" | "TERM_FEEDBACK" | "GRAPH_FEEDBACK"; reviewed?: string | null;
}) {
  const { t, enumLabel, field } = useI18n();
  return (
    <div className="owner-bar">
      <span>
        {kind === "POLICY_QUERY" ? <>{field("owner_dept")}{t("punct.colon")}{enumLabel("department", owner || "RC_FCC")}</>
          : <>{field("steward_dept")}{t("punct.colon")}{enumLabel("department", "RC_KM")}</>}
        {reviewed && <span className="owner-date">{t(kind === "POLICY_QUERY" ? "owner.reviewed" : "owner.term_reviewed", { date: reviewed })}</span>}
      </span>
      <button className="chip accent" onClick={onConsult}><i className="ti ti-message-circle" aria-hidden="true" />{enumLabel("consultation_type", kind)}</button>
    </div>
  );
}

/** One citation: document name first, identification rows, passage (folded), small page image. */
function CiteBody({ c, head, middle, quote, after, foot, onConsult }: {
  c: Cite; head?: React.ReactNode; middle?: React.ReactNode; quote?: React.ReactNode; after?: React.ReactNode; foot?: React.ReactNode;
  onConsult: () => void;
}) {
  const { t } = useI18n();
  const [open, show, hide] = useOverlay("cmp");
  const [full, setFull] = useState(false);
  const text = c.text.replace(/^[^|]*\| /, "");
  const long = text.length > 320;
  useEffect(() => { setFull(false); }, [c.chunk_id]);
  return (
    <>
      {head}
      <div className="prov-title-row">
        <h3 className="prov-title"><DocName d={c} /></h3>
      </div>
      <MetaRows s={c} />
      {c.ref.startsWith("S") && <p className="notice-line"><i className="ti ti-info-circle" aria-hidden="true" />{t("source.notice")}</p>}
      {middle}
      <blockquote className={`quote ${quote ? "new" : ""} ${long && !full ? "folded" : ""}`}>{quote || <mark>{text}</mark>}</blockquote>
      {long && (
        <button className="link-btn" onClick={() => setFull(!full)}>
          {t(full ? "source.collapse" : "source.expand")}<i className={`ti ti-chevron-${full ? "up" : "down"}`} aria-hidden="true" />
        </button>
      )}
      {after}
      <div className="thumb-row">
        <PdfView versionId={c.version_id} rects={c.bbox} page={c.page} width={170} onClick={show} />
        <button className="chip accent big" onClick={show}>
          <i className="ti ti-zoom-in" aria-hidden="true" />{t("source.open_original")}
        </button>
      </div>
      <OwnerBar owner={c.owner_dept} kind="POLICY_QUERY" onConsult={onConsult} reviewed={c.last_review_date} />
      {foot}
      {open && <CompareView c={c} onClose={hide} />}
    </>
  );
}

function citeDraft(c: Cite, lang: string, t: (k: string, v?: Record<string, string>) => string, more: Record<string, unknown> = {}): ConsultDraft {
  const d = docText(c, lang, t);
  return { type: "POLICY_QUERY", question: "", related: { ...more, chunk_id: c.chunk_id },
    about: { icon: "file-text", text: [d.title, d.version, d.where].filter(Boolean).join(" ") } };
}

/** One row of term names (no definitions); the chosen one is shown below. */
function TermPicker({ choices, focus, setFocus }: { choices: TermChoice[]; focus: string | null; setFocus: (id: string) => void }) {
  const { lang } = useI18n();
  if (choices.length < 2 && focus) return null;
  return (
    <div className="term-picker">
      {choices.map((c) => (
        <button key={c.term_id} className={`chip ${focus === `TERM:${c.term_id}` ? "set" : ""}`} onClick={() => setFocus(`TERM:${c.term_id}`)}>
          <i className="ti ti-tag" aria-hidden="true" />{(lang === "zh" && c.name_zh ? c.name_zh : c.name_en).replace(/[\uFF08(].*[)\uFF09]$/, "")}
        </button>
      ))}
    </div>
  );
}

export function Provenance({ turn, active, setActive, onConsult, extra, clearExtra }: {
  turn: Turn | null; active: string | null; setActive: (r: string) => void; onConsult: (d: ConsultDraft) => void;
  extra: ClauseRef | null; clearExtra: () => void;
}) {
  const { t } = useI18n();
  const [shown, setShown] = useState<Cite | null>(null);
  useEffect(() => {
    setShown(null);
    if (extra) api<Cite>(`/api/assistant/sources/${encodeURIComponent(extra.version_id)}/clauses/${encodeURIComponent(extra.clause_no)}`)
      .then(setShown).catch(() => setShown(null));
  }, [extra]);
  const { lang } = useI18n();
  const consult = (c: Cite) => onConsult(citeDraft(c, lang, t, turn ? { turn_id: turn.turn_id } : {}));
  if (extra) {
    if (!shown) return <p className="muted">{t("source.loading")}</p>;
    const back = turn && (turn.evidence.length > 0 || turn.notices.length > 0);
    return (
      <div className="prov">
        <CiteBody c={shown} onConsult={() => consult(shown)} head={back ? (
          <button className="link-btn" onClick={clearExtra}><i className="ti ti-arrow-left" aria-hidden="true" />{t("source.back")}</button>
        ) : null} />
      </div>
    );
  }
  if (!turn || (!turn.evidence.length && !turn.notices.length)) return <p className="muted">{t("source.no_selection")}</p>;
  const cited = new Set(turn.cited.map(String));
  const all = [...turn.evidence.filter((e) => cited.has(e.ref)), ...turn.notices];
  const list = all.length ? all : turn.evidence;
  const c: Cite = list.find((x) => x.ref === active) || list[0];
  return (
    <div className="prov">
      <CiteBody c={c} onConsult={() => consult(c)} head={
        <div className="prov-head">
          <span className="muted small">{t("source.citation")}</span>
          {list.map((x) => (
            <button key={x.ref} className={`cite-tab ${x.ref === c.ref ? "on" : ""}`} onClick={() => setActive(x.ref)}>{x.ref}</button>
          ))}
        </div>
      } />
    </div>
  );
}

type TermDetail = Term & {
  standard: TermChoice | null; glossary_version: string; last_reviewed: string | null;
  synonyms: string[]; variants: Term[]; source: (DocRef & { version_id: string }) | null;
  related: ({ kind: "clause"; version_id: string; clause_no: string } & DocRef | { kind: "term"; term_id: string; name_en: string; name_zh: string | null; rel_label: { en: string; zh: string } | null })[];
};

export function Terms({ focus, setFocus, onConsult, onClause, choices, hint }: {
  focus: string | null; setFocus: (id: string) => void; onConsult: (d: ConsultDraft) => void; onClause: (c: ClauseRef) => void;
  choices: TermChoice[]; hint: string;
}) {
  const { t, lang, enumLabel, field } = useI18n();
  const [detail, setDetail] = useState<TermDetail | null>(null);
  const id = focus?.startsWith("TERM:") ? focus.slice(5) : null;
  useEffect(() => {
    setDetail(null);
    if (id) api<TermDetail>(`/api/assistant/terms/${id}`).then(setDetail).catch(() => setDetail(null));
  }, [id]);
  if (!id) return choices.length ? (
    <div className="terms"><p className="muted">{t(hint)}</p><TermPicker choices={choices} focus={null} setFocus={setFocus} /></div>
  ) : <p className="muted">{t("term.none")}</p>;
  if (!detail) return <p className="muted">{t("source.loading")}</p>;
  const short = (x: TermChoice) => (lang === "zh" && x.name_zh ? x.name_zh : x.name_en);
  const name = (x: Term) => t("term.name_both", { zh: x.name_zh || x.name_en, en: x.name_en });
  const def = (x: Term) => (lang === "zh" && x.definition_zh ? x.definition_zh : x.definition_en);
  // the English interface shows no Chinese synonyms, so the platform runs fully in English
  const syns = detail ? detail.synonyms.filter((x) => lang === "zh" || !/[\u4e00-\u9fff]/.test(x)) : [];
  const open = (d: { version_id: string; clause_no?: string | null }) => d.clause_no && onClause({ version_id: d.version_id, clause_no: d.clause_no });
  return (
    <div className="terms">
      <TermPicker choices={choices} focus={focus} setFocus={setFocus} />
      <div className="meta-1">
        <span className="mtag ok"><i className="ti ti-circle-check" aria-hidden="true" />{enumLabel("term_status", "EFFECTIVE")}</span>
        <span className="mtag"><i className="ti ti-map-pin" aria-hidden="true" />{detail.region.map((r) => enumLabel("region", r)).join(t("punct.list_sep"))}</span>
        {detail.standard?.term_id === detail.term_id && <span className="mtag info"><i className="ti ti-rosette-discount-check" aria-hidden="true" />{field("standard_term")}</span>}
      </div>
      <h3 className="term-name">{name(detail)}</h3>
      <div className="meta-2"><span>{field("term_id")} {detail.term_id}</span><span>{t("term.glossary", { v: detail.glossary_version })}</span></div>
      {detail.standard && detail.standard.term_id !== detail.term_id && (
        <div className="term-row"><span className="term-label">{field("standard_term")}</span>
          <span className="doc-name link" onClick={() => setFocus(`TERM:${detail.standard!.term_id}`)}>
            <i className="ti ti-tag" aria-hidden="true" /><strong>{short(detail.standard)}</strong></span></div>
      )}
      {syns.length > 0 && (
        <div className="term-row"><span className="term-label">{t("term.synonyms")}</span>
          <span>{syns.join(t("punct.list_sep"))}</span></div>
      )}
      <div className="term-row top"><span className="term-label">{t("term.definition")}</span>
        <div><p className="term-def">{def(detail)}</p>{lang === "zh" && <p className="muted small">{detail.definition_en}</p>}</div></div>
      {detail.source && (
        <div className="term-row"><span className="term-label">{t("term.source")}</span>
          <DocName d={detail.source} onClick={() => open(detail.source!)} /></div>
      )}
      {detail.related.length > 0 && (
        <div className="term-row top"><span className="term-label">{t("term.related")}</span>
          <div className="related-list">
            {detail.related.map((r, i) => r.kind === "clause" ? (
              <DocName key={i} d={r} onClick={() => open(r)} />
            ) : (
              <span key={i} className="doc-name link" onClick={() => setFocus(`TERM:${r.term_id}`)}>
                <i className="ti ti-tag" aria-hidden="true" /><strong>{lang === "zh" && r.name_zh ? r.name_zh.replace(/\uFF08.*\uFF09$/, "") : r.name_en}</strong>
                {r.rel_label && <span className="doc-where">{r.rel_label[lang]}</span>}
              </span>
            ))}
          </div></div>
      )}
      {detail.variants.length > 0 && (
        <>
          <h4>{t("term.region_variants")}</h4>
          {detail.variants.map((v) => (
            <div key={v.term_id} className="variant">
              <span className="mtag">{v.region.map((r) => enumLabel("region", r)).join(t("punct.list_sep"))}</span>
              <span>{def(v)}</span>
            </div>
          ))}
        </>
      )}
      <OwnerBar kind="TERM_FEEDBACK" reviewed={detail.last_reviewed} onConsult={() => onConsult({ type: "TERM_FEEDBACK", question: "", related: { term_id: id },
        about: { icon: "tag", text: name(detail) } })} />
    </div>
  );
}

export function GraphTab({ focus, setFocus, onConsult, onClause, inAnswer, choices }: {
  focus: string | null; setFocus: (id: string) => void; onConsult: (d: ConsultDraft) => void;
  onClause: (c: ClauseRef) => void; inAnswer: Set<string>; choices: TermChoice[];
}) {
  const { t } = useI18n();
  if (!focus) return choices.length ? (
    <div className="terms"><p className="muted">{t("graph.none")}</p><TermPicker choices={choices} focus={null} setFocus={setFocus} /></div>
  ) : <p className="muted">{t("term.none")}</p>;
  return (
    <>
      <TermPicker choices={choices} focus={focus} setFocus={setFocus} />
      <GraphView focus={focus} onFocus={setFocus} onClause={onClause} inAnswer={inAnswer}
        foot={(about, reviewed) => <OwnerBar kind="GRAPH_FEEDBACK" reviewed={reviewed} onConsult={() => onConsult({ type: "GRAPH_FEEDBACK", question: "", related: { focus }, about: { icon: "affiliate", text: about } })} />} />
    </>
  );
}

type Change = {
  clause_no: string; change: string; summary_en: string; summary_zh: string; new: Cite | null; old: Cite | null;
  terms: { term_id: string; name_en: string; name_zh: string | null }[];
};
export type Changes = { version_id: string; supersedes: string | null; asset_id: string; changes: Change[] };

/** Policy update: the selected changed clause. Same block as an answer's source (fold, compare with original,
 *  owner, policy question), with the old version above and the changes marked in the new text. */
export function PolicyCompare({ data, clause, onConsult, onMove }: {
  data: Changes | null; clause: string | null; onConsult: (d: ConsultDraft) => void; onMove: (clause: string) => void;
}) {
  const { t, lang, enumLabel } = useI18n();
  if (!data || !clause) return <p className="muted">{t("updates.click_hint")}</p>;
  const c = data.changes.find((x) => x.clause_no === clause);
  if (!c || !c.new) return <p className="muted">{t("updates.click_hint")}</p>;
  const body = (x: Cite | null) => (x ? x.text.replace(/^[^|]*\| /, "") : "");
  const list = data.changes.filter((x) => x.new), i = list.indexOf(c);
  return (
    <div className="prov">
      <CiteBody c={c.new} foot={list.length > 1 && (
        <div className="change-nav">
          <button className="icon-btn" disabled={i <= 0} onClick={() => onMove(list[i - 1].clause_no)}><i className="ti ti-chevron-left" aria-hidden="true" /></button>
          <span className="small muted">{t("updates.change_nav", { i: String(i + 1), n: String(list.length) })}</span>
          <button className="icon-btn" disabled={i >= list.length - 1} onClick={() => onMove(list[i + 1].clause_no)}><i className="ti ti-chevron-right" aria-hidden="true" /></button>
        </div>
      )} onConsult={() => onConsult(citeDraft(c.new!, lang, t))}
        head={<div className={`change ${c.change}`}><span className="mtag">{enumLabel("change_marker", c.change)}</span></div>}
        middle={<h4 className="cmp-label">{t("updates.new_version", { v: c.new.version_number || "" })}</h4>}
        after={<>
          <h4 className="cmp-label">{t("updates.old_version", { v: c.old?.version_number || data.supersedes?.split("@")[1] || "" })}</h4>
          {c.old ? <blockquote className="quote old">{body(c.old)}</blockquote> : <p className="muted small">{t("updates.not_in_old")}</p>}
        </>}
        quote={<DiffText before={body(c.old)} after={body(c.new)} />} />
    </div>
  );
}

/** Words added in the new text are green; words removed from the old text are struck through in red. */
function DiffText({ before, after }: { before: string; after: string }) {
  const a = before.split(/(\s+)/), b = after.split(/(\s+)/);
  const n = a.length, m = b.length;
  const L: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
    L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out: React.ReactNode[] = [];
  let i = 0, j = 0, k = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) { out.push(a[i]); i++; j++; }
    else if (j < m && (i >= n || L[i][j + 1] >= L[i + 1][j])) out.push(<ins key={k++}>{b[j++]}</ins>);
    else out.push(<del key={k++}>{a[i++]}</del>);
  }
  return <>{out}</>;
}

type Consultation = { consultation_id: string; type: string; status: string; question: string; handler_dept: string; created_at: string; reply: string | null };

export function Consult({ draft }: { draft: ConsultDraft }) {
  const { t, enumLabel } = useI18n();
  const [type, setType] = useState(draft.type);
  const [text, setText] = useState(draft.question);
  const [msg, setMsg] = useState("");
  const [recent, setRecent] = useState<Consultation[]>([]);
  const load = () => api<Consultation[]>("/api/assistant/consultations").then(setRecent).catch(() => undefined);
  useEffect(() => { setType(draft.type); setText(draft.question); setMsg(""); }, [draft]);
  useEffect(() => { load(); }, []);
  const handler = type === "POLICY_QUERY" ? "RC_FCC" : "RC_KM";
  async function send(submit: boolean) {
    const r = await api<{ consultation_id: string }>("/api/assistant/consultations", {
      method: "POST", body: JSON.stringify({ type, question: text, related: draft.related, submit }),
    });
    setMsg(t(submit ? "consult.sent" : "consult.saved", { id: r.consultation_id }));
    setText("");
    load();
  }

  return (
    <div className="consult">
      <div className="consult-status"><span className="mtag">{enumLabel("consultation_status", "DRAFT")}</span>
        <span className="small muted">{t("consult.id_hint")}</span></div>
      <label className="small muted">{t("consult.type")}</label>
      <div className="seg">
        {["POLICY_QUERY", "TERM_FEEDBACK", "GRAPH_FEEDBACK"].map((k) => (
          <button key={k} className={k === type ? "on" : ""} onClick={() => setType(k)}>{enumLabel("consultation_type", k)}</button>
        ))}
      </div>
      <label className="small muted">{t("consult.question")}</label>
      <textarea className="input" rows={4} value={text} placeholder={t(type === "POLICY_QUERY" ? "consult.ph_policy" : type === "TERM_FEEDBACK" ? "consult.ph_term" : "consult.ph_graph")}
        onChange={(e) => setText(e.target.value)} />
      <div className="small muted">{t("consult.handler")}{t("punct.colon")}{enumLabel("department", handler)}</div>
      {draft.about && (
        <div className="consult-about"><span className="small muted">{t("consult.related")}{t("punct.colon")}</span>
          <span className="doc-name"><i className={`ti ti-${draft.about.icon}`} aria-hidden="true" /><strong>{draft.about.text}</strong></span></div>
      )}
      <div className="row-end">
        <button className="chip" disabled={!text.trim()} onClick={() => { setText(""); setMsg(""); }}>{t("button.cancel")}</button>
        <button className="chip" disabled={!text.trim()} onClick={() => send(false)}>{t("button.save_draft")}</button>
        <button className="chip primary" disabled={!text.trim()} onClick={() => send(true)}>{t("button.submit")}</button>
      </div>
      {msg && <p className="ok-text small">{msg}</p>}
      <h4>{t("consult.recent")}</h4>
      {recent.length === 0 ? <p className="muted small">{t("consultations.empty")}</p> : recent.slice(0, 5).map((c) => (
        <div key={c.consultation_id} className="recent-row">
          <span className="small muted">{c.consultation_id}</span>
          <span className="grow">{c.question}</span>
          <span className="mtag">{enumLabel("consultation_status", c.status)}</span>
        </div>
      ))}
    </div>
  );
}
