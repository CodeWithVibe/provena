// Answer area and input box of the Knowledge Assistant.
import { Fragment, ReactNode, useEffect, useRef, useState } from "react";
import { DocName, Hover, useToast, StarOn, HeartOn } from "./Common";
import { api } from "../api";
import { useI18n } from "../i18n";
import { Dropdown, GITHUB_REPO_URL, WaitBar } from "../shared/Shell";
import type { AskOptions, Cite, Term, Turn } from "./types";

type Common = { eval_id: string; en: string; zh: string };

export function Composer({ onSend, busy, opts, setOpts, big }: {
  onSend: (q: string) => void; busy: boolean; opts: AskOptions; setOpts: (o: AskOptions) => void; big?: boolean;
}) {
  const { t, lang, enumLabel } = useI18n();
  const [q, setQ] = useState("");
  const [common, setCommon] = useState<Common[]>([]);
  useEffect(() => { api<Common[]>("/api/assistant/common-questions").then(setCommon).catch(() => undefined); }, []);
  const send = () => { if (q.trim() && !busy) { onSend(q.trim()); setQ(""); } };
  const toggleRegion = (r: string) =>
    setOpts({ ...opts, regions: opts.regions.includes(r) ? opts.regions.filter((x) => x !== r) : [...opts.regions, r] });
  const regionLabel = opts.regions.length ? opts.regions.map((r) => enumLabel("region", r)).join(t("punct.list_sep")) : enumLabel("region", "ALL");
  const versionLabel = opts.mode === "AS_OF" ? `${enumLabel("version_mode", "AS_OF")} ${opts.as_of}` : enumLabel("version_mode", opts.mode);
  return (
    <div className={`composer ${big ? "big" : ""}`}>
      <textarea placeholder={t("ask.placeholder")} rows={big ? 3 : 2} value={q} onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} />
      <div className="composer-tools">
        <Dropdown label={<span className="chip accent" data-tip={t("ask.common_tip")}><i className="ti ti-bolt" aria-hidden="true" />{t("ask.common_questions")}</span>}>
          {common.map((c) => (
            <button key={c.eval_id} className="mi wrap" onClick={() => onSend(lang === "zh" ? c.zh : c.en)}>{lang === "zh" ? c.zh : c.en}</button>
          ))}
        </Dropdown>
        <Dropdown tip={t("ask.region_compare_note")} label={<span className={`chip ${opts.regions.length ? "set" : ""}`}><i className="ti ti-map-pin" aria-hidden="true" />{regionLabel}<i className="ti ti-chevron-down" aria-hidden="true" /></span>}>
          <div onClick={(e) => e.stopPropagation()}>
            <button className="mi" onClick={() => setOpts({ ...opts, regions: [] })}>
              {enumLabel("region", "ALL")}{opts.regions.length === 0 && <i className="ti ti-check end" aria-hidden="true" />}
            </button>
            {["US", "UK", "HK"].map((r) => (
              <button key={r} className="mi" onClick={() => toggleRegion(r)}>
                <i className={`ti ti-${opts.regions.includes(r) ? "square-check" : "square"}`} aria-hidden="true" />{enumLabel("region", r)}
              </button>
            ))}
            <p className="muted small pad">{t("ask.region_compare_note")}</p>
          </div>
        </Dropdown>
        <Dropdown label={<span className={`chip ${opts.mode !== "CURRENT" ? "set" : ""}`}><i className="ti ti-history" aria-hidden="true" />{versionLabel}<i className="ti ti-chevron-down" aria-hidden="true" /></span>}>
          <div onClick={(e) => e.stopPropagation()}>
            {(["CURRENT", "AS_OF", "COMPARE"] as const).map((m) => (
              <button key={m} className="mi" onClick={() => setOpts({ ...opts, mode: m })}>
                {enumLabel("version_mode", m)}{opts.mode === m && <i className="ti ti-check end" aria-hidden="true" />}
              </button>
            ))}
            {opts.mode === "AS_OF" && (
              <div className="pad"><input type="date" className="input" value={opts.as_of} onChange={(e) => setOpts({ ...opts, as_of: e.target.value })} /></div>
            )}
            {opts.mode === "COMPARE" && <p className="muted small pad">{t("ask.compare_note")}</p>}
          </div>
        </Dropdown>
        <button className="send" disabled={busy || !q.trim()} aria-label={t("ask.send")} data-tip={t("ask.send")} onClick={send}>
          <i className={`ti ti-${busy ? "loader-2 spin" : "arrow-up"}`} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

/** Split answer text into bold runs, citation markers (light yellow, hover card) and glossary terms (underlined). */
function richText(text: string, turn: Turn, lang: string, onCite: (ref: string) => void, onTerm: (id: string) => void,
                  used: Set<string>): ReactNode[] {
  const names: [string, Term][] = [];
  for (const tm of turn.terms) {
    names.push([tm.name_en.replace(/\s*\(.*\)$/, ""), tm]);
    if (tm.name_zh) names.push([tm.name_zh.replace(/\uFF08.*\uFF09$/, ""), tm]);
  }
  names.sort((a, b) => b[0].length - a[0].length);
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Latin names match whole words only (never "Owner" inside "Ownership")
  const pat = (n: string) => (/^[\x20-\x7e]+$/.test(n) ? `(?<![A-Za-z])${esc(n)}(?![A-Za-z])` : esc(n));
  const termRe = names.length ? new RegExp(`(${names.map(([n]) => pat(n)).join("|")})`, "gi") : null;
  const out: ReactNode[] = [];
  const plain = (s: string, key: string, bold: boolean) => {
    const wrap = (n: ReactNode, k: string) => (bold ? <strong key={k}>{n}</strong> : <Fragment key={k}>{n}</Fragment>);
    if (!termRe) { out.push(wrap(s, key)); return; }
    s.split(termRe).forEach((seg, j) => {
      const hit = names.find(([n]) => n.toLowerCase() === seg.toLowerCase());
      if (hit && !used.has(hit[1].term_id)) {
        used.add(hit[1].term_id);
        const tm = hit[1];
        out.push(wrap(
          <Hover className="term-u" onClick={() => onTerm(tm.term_id)} card={<TermCard tm={tm} lang={lang} />}>{seg}</Hover>,
          `${key}-${j}`));
      } else out.push(wrap(seg, `${key}-${j}`));
    });
  };
  // **bold** runs first, then citation markers inside each run
  text.split(/(\*\*[^*]+\*\*)/g).forEach((run, r) => {
    const bold = /^\*\*[^*]+\*\*$/.test(run);
    const body = bold ? run.slice(2, -2) : run.replace(/\*\*/g, "");
    body.split(/(\[[SC]?\d+\])/g).forEach((part, i) => {
      const key = `${r}-${i}`;
      const m = part.match(/^\[([SC]?\d+)\]$/);
      if (m && m[1].startsWith("C")) {
        const entry = turn.catalogue?.find((x) => x.ref === m[1]);
        if (entry) out.push(<Hover key={key} className="cite" card={<span className="small">{entry.line}</span>}>{m[1]}</Hover>);
        return;
      }
      if (m) {
        const c = m[1].startsWith("S") ? turn.notices.find((x) => x.ref === m[1]) : turn.evidence.find((x) => x.ref === m[1]);
        if (c) out.push(<Hover key={key} className="cite" onClick={() => onCite(c.ref)} card={<CiteCard c={c} />}>{c.ref}</Hover>);
        return;
      }
      plain(part, key, bold);
    });
  });
  return out;
}

function CiteCard({ c }: { c: Cite }) {
  const { t } = useI18n();
  return (
    <>
      <DocName d={c} small />
      <span className="muted small">{t("doc.page", { n: String(c.page) })}</span>
      <span className="small">{c.text.replace(/^[^|]*\| /, "").slice(0, 220)}…</span>
      <span className="small link-text">{t("term.more")}</span>
    </>
  );
}

function TermCard({ tm, lang }: { tm: Term; lang: string }) {
  const { t } = useI18n();
  return (
    <>
      <strong>{t("term.name_both", { zh: tm.name_zh || tm.name_en, en: tm.name_en })}</strong>
      <span className="small">{lang === "zh" && tm.definition_zh ? tm.definition_zh : tm.definition_en}</span>
      <span className="small link-text">{t("term.more")}</span>
    </>
  );
}

/** Plain text of an answer for the clipboard: no markers, no bold marks. */
const plainText = (p: string) => p.replace(/\s*\[[SC]?\d+\]/g, "").replace(/\*\*/g, "");

export function AnswerView({ turn, latest, onCite, onTerm, onAsk, onConsult, onUpdate, onOpenSources, level }: {
  turn: Turn; latest: boolean; onCite: (ref: string) => void; onTerm: (id: string) => void; onAsk: (q: string) => void;
  onConsult: () => void; onUpdate: (patch: Partial<Turn>) => void; onOpenSources: () => void; level: string;
}) {
  const { t, lang, enumLabel } = useI18n();
  const [steps, setSteps] = useState(false);
  const [copied, setCopied] = useState(false);
  const [askWhy, setAskWhy] = useState(false);
  const [why, setWhy] = useState("");
  const [toast, showToast] = useToast();
  const patch = (body: Partial<Turn> & { note?: string }) => {
    const { note, ...local } = body;
    onUpdate(local);
    api(`/api/assistant/turns/${turn.turn_id}`, { method: "PATCH", body: JSON.stringify(body) }).catch(() => undefined);
    return note;
  };
  const copy = () => {
    navigator.clipboard?.writeText(turn.points.map((p, i) => `${i + 1}. ${plainText(p)}`).join("\n"));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  const star = () => { patch({ starred: !turn.starred }); showToast(t(turn.starred ? "ask.unfavourited" : "ask.favourited")); };
  const feedback = (f: "USEFUL" | "WRONG") => {
    const next = turn.feedback === f ? "" : f;
    patch({ feedback: next as Turn["feedback"] });
    setAskWhy(next === "WRONG");
    if (next === "USEFUL") showToast(t("ask.feedback_thanks"));
  };
  const sendWhy = () => { patch({ note: why }); setAskWhy(false); setWhy(""); showToast(t("ask.feedback_thanks")); };
  const regions = turn.regions.length ? turn.regions.map((r) => enumLabel("region", r)).join(t("punct.list_sep")) : enumLabel("region", "ALL");
  const used = new Set<string>();
  const rt = (s: string) => richText(s, turn, lang, onCite, onTerm, used);
  if (turn.reason === "fixed_reply") {
    const keys = turn.reply || [];
    const copyFixed = () => { navigator.clipboard?.writeText(keys.map((k) => t(k)).join("\n")); setCopied(true); setTimeout(() => setCopied(false), 1500); };
    const list = keys.length > 2 && keys[0] === "persona.help";
    return (
      <div className="turn">
        <div className="q-bubble">{turn.question}</div>
        <div className="answer fixed-reply">
          {list ? <><p>{t(keys[0])}</p><ul>{keys.slice(1).map((k) => <li key={k}>{t(k)}</li>)}</ul></>
            : keys.map((k) => <p key={k}>{t(k)}</p>)}
          {keys[0] === "persona.no_key" && <p><a className="info-text" href={`${GITHUB_REPO_URL}/blob/main/docs/build-your-own${lang === "zh" ? ".zh-CN" : ""}.md`} target="_blank" rel="noreferrer">
            {t("persona.no_key_link")} <i className="ti ti-external-link" aria-hidden="true" /></a></p>}
          {(turn.suggest || []).length > 0 && (
            <div className="followups">
              {turn.suggest!.map((x, i) => <button key={i} className="followup" onClick={() => onAsk(lang === "zh" ? x.zh : x.en)}><i className="ti ti-corner-down-right" aria-hidden="true" />{lang === "zh" ? x.zh : x.en}</button>)}
            </div>
          )}
          <div className="actions">
            <button className="icon-btn" data-tip={t(copied ? "ask.copied" : "ask.copy")} onClick={copyFixed}><i className={`ti ti-${copied ? "check" : "copy"}`} aria-hidden="true" /></button>
            {turn.intent === "HELP" && <button className="chip ghost" onClick={() => window.dispatchEvent(new Event("provena:help"))}><i className="ti ti-help-circle" aria-hidden="true" />{t("menu.help")}</button>}
            {turn.closing && <button className="chip ghost" onClick={onConsult}><i className="ti ti-message-circle" aria-hidden="true" />{t("ask.to_consultation")}</button>}
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="turn">
      <div className="q-bubble">{turn.question}</div>
      <div className="answer">
        <button className="steps-line" onClick={() => setSteps(!steps)}>
          <i className="ti ti-search" aria-hidden="true" />
          <span>{t("ask.retrieved_cited", { n: String(turn.retrieved), m: String(new Set(turn.cited.map((n) => turn.evidence.find((e) => e.ref === String(n))?.version_id)).size) })}</span>
          <i className={`ti ti-chevron-${steps ? "up" : "down"}`} aria-hidden="true" />
        </button>
        <span className="steps-link" onClick={onOpenSources}>{t("panel.provenance")}</span>
        {steps && (
          <ol className="steps">
            <li>{t("ask.step_understand")}{turn.steps.expanded_query[0] && <span className="muted"> — {t("ask.expanded_query")}{t("punct.colon")}{turn.steps.expanded_query[0]}</span>}</li>
            <li>{t("ask.step_filter")} <span className="muted">— {t("ask.filter_detail", { date: turn.as_of, regions, level: enumLabel("classification", level) })}</span></li>
            <li>{t("ask.step_search", { k: String(turn.steps.by_source.keyword), v: String(turn.steps.by_source.vector), g: String(turn.steps.by_source.graph) })}</li>
            <li>{t("ask.step_rerank", { n: String(turn.steps.reranked) })}</li>
          </ol>
        )}
        {(turn.mode === "AS_OF" || turn.compare_date) && (
          <div className="mode-line">
            <i className="ti ti-calendar" aria-hidden="true" />
            {turn.compare_date ? t("ask.compare_dates", { a: turn.as_of, b: turn.compare_date }) : t("ask.answered_as_of", { date: turn.as_of })}
          </div>
        )}
        {turn.refused ? (
          <div className="refused">
            <p>{turn.points.length ? null : t("ask.refused")}</p>
            {turn.points.length > 0 && <ol>{turn.points.map((p, i) => <li key={i}>{rt(p)}</li>)}</ol>}
            {turn.summary && <p>{rt(turn.summary)}</p>}
            <p className="muted small">{t(turn.closing ? "ask.closing_policy" : "ask.refused_hint")}</p>
          </div>
        ) : (
          <ol className="points">
            {turn.points.map((p, i) => <li key={i}>{rt(p.replace(/^\d+[.)\u3001]\s*/, ""))}</li>)}
          </ol>
        )}
        {turn.outside_access > 0 && (
          <div className="outside"><i className="ti ti-lock" aria-hidden="true" />{t("ask.outside_access", { n: String(turn.outside_access) })}</div>
        )}
        <div className="actions">
          <button className={`icon-btn ${turn.starred ? "on star" : ""}`} data-tip={t("ask.favourite")} onClick={star}>
            {turn.starred ? <StarOn /> : <i className="ti ti-star" aria-hidden="true" />}
          </button>
          <button className="icon-btn" data-tip={t(copied ? "ask.copied" : "ask.copy")} onClick={copy}><i className={`ti ti-${copied ? "check" : "copy"}`} aria-hidden="true" /></button>
          <button className={`icon-btn ${turn.feedback === "USEFUL" ? "on good" : ""}`} data-tip={enumLabel("answer_feedback", "USEFUL")} onClick={() => feedback("USEFUL")}>
            {turn.feedback === "USEFUL" ? <HeartOn /> : <i className="ti ti-heart" aria-hidden="true" />}
          </button>
          <button className={`icon-btn ${turn.feedback === "WRONG" ? "on bad" : ""}`} data-tip={enumLabel("answer_feedback", "WRONG")} onClick={() => feedback("WRONG")}>
            <i className="ti ti-flag" aria-hidden="true" />
          </button>
          <button className="chip ghost" onClick={onConsult}><i className="ti ti-message-circle" aria-hidden="true" />{t("ask.to_consultation")}</button>
        </div>
        {askWhy && (
          <div className="why-box">
            <input className="input" placeholder={t("ask.wrong_reason")} value={why} onChange={(e) => setWhy(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && sendWhy()} />
            <button className="chip primary" onClick={sendWhy}>{t("button.submit")}</button>
          </div>
        )}
        {latest && turn.followups.length > 0 && (
          <div className="followups">
            {turn.followups.map((f, i) => <button key={i} className="followup" onClick={() => onAsk(f)}><i className="ti ti-corner-down-right" aria-hidden="true" />{f}</button>)}
          </div>
        )}
      </div>
      {toast}
    </div>
  );
}

export function Pending({ question }: { question: string }) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, []);
  return (
    <div className="turn" ref={ref}>
      <div className="q-bubble">{question}</div>
      <div className="answer muted"><i className="ti ti-loader-2 spin" aria-hidden="true" /> {t("ask.searching")}
        <WaitBar expected={20} bar={false} text={(p, n) => t("ask.wait_note") + t("ask.elapsed", { p: String(p), n: String(n) })} /></div>
    </div>
  );
}

export type { Term };
