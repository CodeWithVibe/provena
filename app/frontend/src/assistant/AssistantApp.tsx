// Business-unit Knowledge Assistant. No internal tools appear here.
import { useCallback, useEffect, useRef, useState } from "react";
import { NavLink, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { api, ApiError, Me } from "../api";
import { useI18n } from "../i18n";
import { Shell } from "../shared/Shell";
import { AnswerView, Composer, Pending } from "./Chat";
import { MoreMenu, useOverlay } from "./Common";
import { AllHistory, Favourites, MyConsultations, PolicyUpdates } from "./Pages";
import { Changes, ClauseRef, Consult, ConsultDraft, GraphTab, PolicyCompare, Provenance, Terms } from "./SidePanel";
import type { AskOptions, Conversation, Turn } from "./types";

const today = () => new Date().toISOString().slice(0, 10);

export default function AssistantApp() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const cid = params.get("c");
  const onUpdates = location.pathname.endsWith("/policy_updates");

  const [turns, setTurns] = useState<Turn[]>([]);
  const [pending, setPending] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const [opts, setOpts] = useState<AskOptions>({ mode: "CURRENT", as_of: today(), regions: [] });
  const [history, setHistory] = useState<Conversation[]>([]);
  const [updates, setUpdates] = useState(0);
  const [answered, setAnswered] = useState(0);

  // The side panel's state lives in the address too, so Back and Refresh return to the same view
  const init = useRef(new URLSearchParams(location.search)).current;
  const split = (v: string | null) => (v && v.includes("|") ? v.split("|") : null);
  const [panelOpen, setPanelOpen] = useState(!!init.get("p"));
  const [panelTab, setPanelTab] = useState(init.get("p") || "provenance");
  const [activeTurn, setActiveTurn] = useState<number | null>(init.get("tn") ? Number(init.get("tn")) : null);
  const [activeCite, setActiveCite] = useState<string | null>(init.get("cite"));
  const [extra, setExtra] = useState<ClauseRef | null>(() => { const x = split(init.get("ex")); return x ? { version_id: x[0], clause_no: x[1] } : null; });
  const [termFocus, setTermFocus] = useState<string | null>(init.get("term"));
  const [draft, setDraft] = useState<ConsultDraft>({ type: "POLICY_QUERY", question: "", related: {} });
  const [pick, setPick] = useState<{ version_id: string; clause: string } | null>(() => {
    const v = init.get("pv"), c = init.get("pc"); return v && c ? { version_id: v, clause: c } : null; });
  const [maxOpen, openMax, closeMax] = useOverlay("max");
  const [changes, setChanges] = useState<Changes | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [newTitle, setNewTitle] = useState("");
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);

  const loadHistory = useCallback(() => api<Conversation[]>("/api/assistant/conversations").then(setHistory).catch(() => undefined), []);
  useEffect(() => {
    loadHistory();
    api<{ related_questions: unknown[]; update_kind: string }[]>("/api/assistant/policy-updates")
      .then((u) => setUpdates(u.filter((x) => x.related_questions.length || x.update_kind === "PENDING_EFFECTIVE").length)).catch(() => undefined);
    // My consultations: replies the user has not yet seen
    api<{ status: string }[]>("/api/assistant/consultations").then((c) => setAnswered(c.filter((x) => x.status === "ANSWERED").length)).catch(() => undefined);
  }, [loadHistory]);

  // A refresh shows the page under a full-screen layer, not the layer itself
  useEffect(() => {
    const p = new URLSearchParams(location.search);
    if (p.has("cmp") || p.has("max")) { p.delete("cmp"); p.delete("max"); navigate({ pathname: location.pathname, search: p.toString() }, { replace: true }); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep the address in step with the side panel (replace, so Back is not flooded)
  useEffect(() => {
    const st = location.state as { ask?: string; overlay?: string } | null;
    if (st?.ask) return;
    const p = new URLSearchParams(location.search);
    const set = (k: string, v: string | null) => (v ? p.set(k, v) : p.delete(k));
    set("p", panelOpen ? panelTab : null);
    set("tn", panelOpen && activeTurn ? String(activeTurn) : null);
    set("cite", panelOpen ? activeCite : null);
    set("term", panelOpen ? termFocus : null);
    set("ex", panelOpen && extra ? `${extra.version_id}|${extra.clause_no}` : null);
    set("pv", onUpdates && pick ? pick.version_id : null);
    set("pc", onUpdates && pick ? pick.clause : null);
    if (!panelOpen) p.delete("max");
    const next = p.toString();
    if (next !== location.search.replace(/^\?/, "")) navigate({ pathname: location.pathname, search: next }, { replace: true, state: st?.overlay ? st : null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panelOpen, panelTab, activeTurn, activeCite, termFocus, extra, pick, location.pathname, location.search]);

  // Switching to another conversation starts the panel afresh
  const lastCid = useRef(cid);
  useEffect(() => {
    if (lastCid.current === cid) return;
    lastCid.current = cid;
    setActiveTurn(null); setActiveCite(null); setExtra(null); setTermFocus(null);
  }, [cid]);

  // Open a conversation from history, or start fresh
  useEffect(() => {
    if (!cid) { if (!pending) setTurns([]); return; }
    if (turns.length && turns[0].conversation_id === cid) return;
    api<{ turns: Turn[] }>(`/api/assistant/conversations/${cid}`).then((c) => setTurns(c.turns)).catch(() => setTurns([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cid]);

  // Re-ask from policy updates
  useEffect(() => {
    const q = (location.state as { ask?: string } | null)?.ask;
    if (q) { navigate(location.pathname, { replace: true, state: null }); ask(q, true); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.state]);

  useEffect(() => { if (!scrollTo) bottom.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [turns.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // Policy updates: the selected changed clause fills Sources (old and new), Terms and Graph
  useEffect(() => {
    if (!pick) { setChanges(null); return; }
    if (changes?.version_id === pick.version_id) return;
    api<Changes>(`/api/assistant/policy-updates/${encodeURIComponent(pick.version_id)}/changes`).then(setChanges).catch(() => setChanges(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pick]);

  async function ask(question: string, fresh = false) {
    setErr("");
    setPending(question);
    try {
      const r = await api<Turn>("/api/assistant/ask", {
        method: "POST",
        body: JSON.stringify({ question, conversation_id: fresh ? null : cid, mode: opts.mode, as_of: opts.mode === "AS_OF" ? opts.as_of : null, regions: opts.regions }),
      });
      setTurns((ts) => (fresh || !cid ? [r] : [...ts, r]));
      setActiveTurn(r.turn_id);
      setActiveCite(null);
      setExtra(null);
      setTermFocus(null);
      if (!cid || fresh) { lastCid.current = r.conversation_id; navigate(`/assistant/new_question?c=${r.conversation_id}`); }
      loadHistory();
    } catch (e) {
      setErr(t((e as ApiError).code || "error.network"));
    } finally {
      setPending(null);
    }
  }

  const current = turns.find((x) => x.turn_id === activeTurn) || turns[turns.length - 1] || null;
  const openPanel = (tab: string) => { setPanelTab(tab); setPanelOpen(true); };
  const onConsult = (d: ConsultDraft) => { setDraft(d); openPanel("consultation"); };
  // From My favourites: open that answer's conversation, scroll to the answer, optionally with a consultation draft
  const [scrollTo, setScrollTo] = useState<number | null>(null);
  const openFavourite = (x: Turn, consult = false) => {
    lastCid.current = x.conversation_id;
    setActiveTurn(x.turn_id); setActiveCite(null); setExtra(null); setTermFocus(null); setScrollTo(x.turn_id);
    if (consult) { setDraft(answerDraft(x)); openPanel("consultation"); }
    navigate(`/assistant/new_question?c=${x.conversation_id}`);
  };
  useEffect(() => {
    if (!scrollTo || !turns.some((x) => x.turn_id === scrollTo)) return;
    const el = document.getElementById(`turn-${scrollTo}`);
    if (el) { el.scrollIntoView({ block: "start" }); el.classList.add("flash"); setTimeout(() => el.classList.remove("flash"), 1600); }
    setScrollTo(null);
  }, [turns, scrollTo]);
  const answerDraft = (x: Turn): ConsultDraft => ({ type: "POLICY_QUERY", question: "", related: { turn_id: x.turn_id }, about: { icon: "message-circle", text: x.question } });
  const openClause = (c: ClauseRef) => { setExtra(c); openPanel("provenance"); };
  const openTerm = (id: string) => { setTermFocus(id); openPanel("terms"); };

  // What the answer used: its terms and the clauses it cited (yellow rings in the graph)
  const inAnswer = new Set<string>();
  current?.terms.forEach((x) => inAnswer.add(`TERM:${x.term_id}`));
  current?.evidence.filter((e) => current.cited.map(String).includes(e.ref) && e.clause_no)
    .forEach((e) => inAnswer.add(`${e.version_id}#${e.clause_no}`));

  // Opening the consultation tab directly (e.g. from My favourites) is about the current answer
  useEffect(() => {
    if (panelOpen && panelTab === "consultation" && !Object.keys(draft.related).length && current && !onUpdates) setDraft(answerDraft(current));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panelOpen, panelTab, current?.turn_id]);

  const pickedChange = changes?.changes.find((c) => c.clause_no === pick?.clause) || null;
  const policyTerms = pickedChange?.terms || [];
  const answerTerms = current?.terms || [];
  const panelBody = onUpdates ? (
    panelTab === "provenance" ? <PolicyCompare data={changes} clause={pick?.clause || null} onConsult={onConsult}
      onMove={(c) => pick && setPick({ version_id: pick.version_id, clause: c })} />
      : panelTab === "terms" ? (
        pick ? <Terms focus={termFocus} setFocus={setTermFocus} onConsult={onConsult} onClause={openClause} choices={policyTerms} hint="term.pick" />
          : <p className="muted">{t("updates.click_hint")}</p>)
        : panelTab === "graph" ? (pick ? <GraphTab focus={termFocus} setFocus={openTerm} choices={policyTerms}
          onConsult={onConsult} onClause={openClause} inAnswer={new Set([`${pick.version_id}#${pick.clause}`])} />
          : <p className="muted">{t("updates.click_hint")}</p>)
          : <Consult draft={draft} />
  ) : (
    panelTab === "provenance" ? <Provenance turn={current} active={activeCite} setActive={(r) => { setExtra(null); setActiveCite(r); }}
      onConsult={onConsult} extra={extra} clearExtra={() => setExtra(null)} />
      : panelTab === "terms" ? <Terms focus={termFocus} setFocus={setTermFocus} onConsult={onConsult} onClause={openClause} choices={answerTerms} hint="term.pick_answer" />
        : panelTab === "graph" ? <GraphTab focus={termFocus} setFocus={openTerm} onConsult={onConsult} onClause={openClause} inAnswer={inAnswer} choices={answerTerms} />
          : <Consult draft={draft} />
  );
  useEffect(() => {
    // Choosing a changed clause selects its first term for the Terms and Graph tabs
    if (onUpdates && pick && changes) setTermFocus(policyTerms[0] ? `TERM:${policyTerms[0].term_id}` : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickedChange?.clause_no, changes?.version_id]);

  const patchConv = (id: string, body: object) =>
    api(`/api/assistant/conversations/${id}`, { method: "PATCH", body: JSON.stringify(body) }).then(loadHistory).catch(() => undefined);
  const now = Date.now();
  const recent = (days: number, from = 0) => history.filter((h) => {
    const age = (now - new Date(h.updated_at).getTime()) / 86400000;
    return !h.pinned && age >= from && age < days;
  });
  const histLink = (h: Conversation, wide = false) => renaming === h.conversation_id ? (
    <input key={h.conversation_id} className="input hist-input" value={newTitle} autoFocus onChange={(e) => setNewTitle(e.target.value)}
      onBlur={() => setRenaming(null)}
      onKeyDown={(e) => {
        if (e.key === "Enter" && newTitle.trim()) { patchConv(h.conversation_id, { title: newTitle }); setRenaming(null); }
        if (e.key === "Escape") setRenaming(null);
      }} />
  ) : (
    <div key={h.conversation_id} className={`hist-wrap ${wide ? "wide" : ""}`}>
      <NavLink to={`/assistant/new_question?c=${h.conversation_id}`} className={() => `menu-item hist ${h.conversation_id === cid && !wide ? "active" : ""}`}>
        {h.pinned && <i className="ti ti-pin hist-pin" aria-hidden="true" />}<span className="hist-title">{h.title}</span>
        {wide && <span className="muted small hist-date">{h.updated_at.slice(0, 16).replace("T", " ")}</span>}
      </NavLink>
      <MoreMenu className="hist-more">{(close) => (
        <>
          <button className="mi" onClick={() => { close(); setRenaming(h.conversation_id); setNewTitle(h.title); }}><i className="ti ti-pencil" aria-hidden="true" />{t("history.rename")}</button>
          <button className="mi" onClick={() => { close(); patchConv(h.conversation_id, { pinned: !h.pinned }); }}><i className="ti ti-pin" aria-hidden="true" />{t(h.pinned ? "history.unpin" : "history.pin")}</button>
          <button className="mi danger" onClick={() => { close(); setConfirmDel(h.conversation_id); }}><i className="ti ti-trash" aria-hidden="true" />{t("history.delete")}</button>
        </>
      )}</MoreMenu>
      {confirmDel === h.conversation_id && (
        <div className="confirm-box side">
          <span>{t("history.delete_confirm")}</span>
          <span className="row-end">
            <button className="chip" onClick={() => setConfirmDel(null)}>{t("button.cancel")}</button>
            <button className="chip danger" onClick={() => {
              patchConv(h.conversation_id, { hidden: true }); setConfirmDel(null);
              if (h.conversation_id === cid) navigate("/assistant/new_question");
            }}>{t("history.delete")}</button>
          </span>
        </div>
      )}
    </div>
  );
  const pinned = history.filter((h) => h.pinned);
  const sidebarHistory = (
    <nav className="menu-group">
      {pinned.length > 0 && <div className="group-title">{t("history.pin")}</div>}
      {pinned.map((h) => histLink(h))}
      {recent(1).length > 0 && <div className="group-title">{t("menu.history_today")}</div>}
      {recent(1).slice(0, 8).map((h) => histLink(h))}
      {recent(7, 1).length > 0 && <div className="group-title">{t("menu.history_week")}</div>}
      {recent(7, 1).slice(0, 8).map((h) => histLink(h))}
      <NavLink to="/assistant/history" className="menu-item subtle">
        {t("menu.history_all")}<i className="ti ti-chevron-right" aria-hidden="true" />
      </NavLink>
    </nav>
  );

  function chat(me: Me) {
    if (!turns.length && !pending) {
      return (
        <div className="ask-page">
          <h1>{t("app.tagline")}</h1>
          <Composer big onSend={(q) => ask(q, true)} busy={!!pending} opts={opts} setOpts={setOpts} />
          {err && <p className="error">{err}</p>}
        </div>
      );
    }
    return (
      <div className="chat">
        <div className="thread">
          {turns.map((x, i) => (
            <div key={x.turn_id} id={`turn-${x.turn_id}`} className="turn-wrap"><AnswerView turn={x} latest={i === turns.length - 1 && !pending} level={me.account.max_classification}
              onCite={(ref) => { api("/api/assistant/events", { method: "POST", body: JSON.stringify({ kind: "VIEW_SOURCE", turn_id: x.turn_id }) }).catch(() => undefined); setActiveTurn(x.turn_id); setActiveCite(ref); setExtra(null); openPanel("provenance"); }}
              onOpenSources={() => { setActiveTurn(x.turn_id); setActiveCite(null); setExtra(null); openPanel("provenance"); }}
              onTerm={(id) => { setActiveTurn(x.turn_id); openTerm(`TERM:${id}`); }}
              onAsk={(q) => ask(q)}
              onConsult={() => { setActiveTurn(x.turn_id); onConsult(answerDraft(x)); }}
              onUpdate={(p) => setTurns((ts) => ts.map((y) => (y.turn_id === x.turn_id ? { ...y, ...p } : y)))} /></div>
          ))}
          {pending && <Pending question={pending} />}
          {err && <p className="error">{err}</p>}
          <div ref={bottom} />
        </div>
        <div className="chat-input">
          <Composer onSend={(q) => ask(q)} busy={!!pending} opts={opts} setOpts={setOpts} />
        </div>
      </div>
    );
  }

  return (
    <Shell
      iface="ASSISTANT"
      panelTabs={[{ key: "provenance" }, { key: "terms" }, { key: "graph" }, { key: "consultation" }]}
      sidebarExtra={sidebarHistory}
      extraItems={["history"]}
      badges={{ policy_updates: updates, my_consultations: answered }}
      panel={{ open: panelOpen, setOpen: setPanelOpen, tab: panelTab, setTab: setPanelTab, body: panelBody,
        max: maxOpen, setMax: (b) => (b ? openMax() : closeMax()) }}
      render={(item, me) =>
        !item || item === "new_question" ? chat(me)
          : item === "policy_updates" ? <PolicyUpdates picked={pick}
              onPick={(v, c) => { setPick({ version_id: v, clause: c }); openPanel("provenance"); }}
              onReask={(q) => navigate("/assistant/new_question", { state: { ask: q } })} />
            : item === "my_consultations" ? <MyConsultations />
              : item === "my_favourites" ? <Favourites onOpen={openFavourite} />
                : item === "history" ? <AllHistory items={history} row={(h) => histLink(h, true)} />
                  : <p className="muted">{t("page.coming_soon")}</p>
      }
    />
  );

}
