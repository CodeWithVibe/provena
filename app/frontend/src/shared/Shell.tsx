// Common frame for both interfaces: top bar, sidebar, centre, side panel.
import { ReactNode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { NavLink, useNavigate, useParams } from "react-router-dom";
import { api, ApiError, Me, Notifications, session } from "../api";
import { Lang, useI18n } from "../i18n";
import { homePath } from "../Login";

export function Dropdown({ label, children, className = "", tip }: {
  label: ReactNode; children: ReactNode; className?: string; tip?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);
  return (
    <div className={`dropdown ${className}`} ref={ref}>
      <button className="tb-btn" data-tip={open ? undefined : tip} onClick={() => setOpen(!open)}>
        {label}
      </button>
      {open && <div className="menu-pop" onClick={() => setOpen(false)}>{children}</div>}
    </div>
  );
}

/** Progress for slow actions: an estimated share that eases towards 95% until the action ends, plus elapsed seconds,
 *  so a long wait never looks like a hang. `text` receives the percentage and the seconds. */
export function WaitBar({ expected, text, bar = true }: { expected: number; text: (p: number, n: number) => string; bar?: boolean }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    const t0 = Date.now();
    const h = window.setInterval(() => setN(Math.floor((Date.now() - t0) / 1000)), 500);
    return () => window.clearInterval(h);
  }, []);
  const p = Math.min(95, Math.round(100 * (1 - Math.exp((-1.6 * n) / expected))));
  return (
    <div className="wait-bar" role="progressbar" aria-valuenow={p} aria-valuemin={0} aria-valuemax={100}>
      {bar && <div className="wait-track"><i style={{ width: `${p}%` }} /></div>}
      <span className="small muted">{text(p, n)}</span>
    </div>
  );
}

/** In-page confirmation in the interface style, replacing the browser's own dialog. Resolves true on confirm. */
export function askConfirm(message: string, ok: string, cancel: string, danger = false): Promise<boolean> {
  return new Promise((resolve) => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const done = (v: boolean) => { root.unmount(); host.remove(); resolve(v); };
    root.render(
      <div className="modal-back" onClick={() => done(false)} onKeyDown={(e) => e.key === "Escape" && done(false)}>
        <div className="modal confirm-modal" role="alertdialog" onClick={(e) => e.stopPropagation()}>
          <p>{message}</p>
          <div className="row-end">
            <button className="chip" onClick={() => done(false)}>{cancel}</button>
            <button className={`chip ${danger ? "danger" : "primary"}`} autoFocus onClick={() => done(true)}>{ok}</button>
          </div>
        </div>
      </div>);
  });
}

/** Site footer shared by the login page and every page of both interfaces. */
export function SiteFoot() {
  const { t } = useI18n();
  return (
    <footer className="site-foot">
      <p>{t("app.simulation_notice")}</p>
      <p className="small">{t("app.licence_notice")}</p>
      <p className="copyright">© 2026 CodeWithVibe · <a href={GITHUB_URL} target="_blank" rel="noreferrer">{GITHUB_LABEL}</a></p>
    </footer>
  );
}

const FAVICON_PATH: Record<string, string> = {   // brand mark: dark square with sparkle (assistant) or books (platform)
  ASSISTANT: "<path d='M16 7l2.2 6.3L24.5 15.5l-6.3 2.2L16 24l-2.2-6.3L7.5 15.5l6.3-2.2z' fill='#fff'/><circle cx='23.5' cy='8.5' r='1.6' fill='#fff'/>",
  PLATFORM: "<rect x='8.5' y='8' width='4' height='16' rx='1' fill='#fff'/><rect x='14' y='8' width='4' height='16' rx='1' fill='#fff'/><rect x='19.5' y='9.2' width='4' height='15' rx='1' transform='rotate(-12 21.5 16.7)' fill='#fff'/>",
};
export function setFavicon(iface: string) {
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'><rect width='32' height='32' rx='8' fill='#1b2d4f'/>${FAVICON_PATH[iface] || FAVICON_PATH.ASSISTANT}</svg>`;
  let link = document.querySelector<HTMLLinkElement>("link[rel='icon']");
  if (!link) { link = document.createElement("link"); link.rel = "icon"; document.head.appendChild(link); }
  link.type = "image/svg+xml";
  link.href = `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** Marker for an extension point: greyed item that only explains itself when used. */
export function ExtItem({ icon, label }: { icon?: string; label: string }) {
  const { t } = useI18n();
  const [on, setOn] = useState(false);
  return (
    <button
      className={`mi off ${on ? "tip-on" : ""}`}
      data-tip={t("extension.tooltip")}
      onClick={(e) => {
        e.stopPropagation();
        setOn(true);
        setTimeout(() => setOn(false), 1800);
      }}
    >
      {icon && <i className={`ti ti-${icon}`} aria-hidden="true" />}
      {label}
      <span className="end ext">
        <i className="ti ti-puzzle" aria-hidden="true" />
        {t("extension.badge")}
      </span>
    </button>
  );
}

export function LanguageSelect() {
  const { t, lang, setLang } = useI18n();
  return (
    <Dropdown tip={t("topbar.language")} label={<><i className="ti ti-world" aria-hidden="true" />{t(`lang.${lang}`)}<i className="ti ti-chevron-down caret" aria-hidden="true" /></>}>
      {(["zh", "en"] as Lang[]).map((l) => (
        <button key={l} className="mi" onClick={() => setLang(l)}>
          {t(`lang.${l}`)}
          {l === lang && <i className="ti ti-check end" aria-hidden="true" />}
        </button>
      ))}
    </Dropdown>
  );
}

export function Logo({ iface }: { iface: "ASSISTANT" | "PLATFORM" }) {
  const { enumLabel } = useI18n();
  return (
    <span className="logo">
      <span className="mark"><i className={`ti ti-${iface === "ASSISTANT" ? "sparkles" : "books"}`} aria-hidden="true" /></span>
      {enumLabel("interface", iface)}
    </span>
  );
}

// "For me" sidebar badges, from the same event source as the bell
const BADGE_STAGES: Record<string, string[]> = {
  to_submit: ["SUBMISSION", "BACKFILL"], to_approve: ["APPROVAL"], to_catalogue: ["CATALOGUING", "ASSESSMENT"],
  to_accept: ["ACCEPTANCE", "RELEASE", "ENABLEMENT"], to_ingest: ["INGESTION", "IMPLEMENTATION"],
};

const ITEM_ICONS: Record<string, string> = {
  policy_updates: "file-text", my_consultations: "message-circle", my_favourites: "star",
};

type ShellProps = {
  iface: "ASSISTANT" | "PLATFORM";
  panelTabs: { key: string; icon?: string }[];
  sidebarExtra?: ReactNode;
  render: (item: string | undefined, me: Me) => ReactNode;
  /** Optional controlled side panel (the assistant fills it with sources, terms, graph and consultation). */
  extraItems?: string[];
  badges?: Record<string, number>;
  panel?: { open: boolean; setOpen: (b: boolean) => void; tab: string; setTab: (t: string) => void; body: ReactNode;
    max?: boolean; setMax?: (b: boolean) => void };
};

export function Shell({ iface, panelTabs, sidebarExtra, render, panel, extraItems = [], badges = {} }: ShellProps) {
  const { t, enumLabel, accountName } = useI18n();
  const navigate = useNavigate();
  const { item } = useParams();
  const [me, setMe] = useState<Me | null>(null);
  const [notes, setNotes] = useState<Notifications>({ todo: [], reminders: [], activity: [], messages: [] });
  const [collapsed, setCollapsed] = useState(false);
  const [help, setHelp] = useState(false);
  useEffect(() => { const open = () => setHelp(true); window.addEventListener("provena:help", open); return () => window.removeEventListener("provena:help", open); }, []);
  useEffect(() => {    // browser tab title: account and interface, so several demo tabs stay distinguishable
    if (me) document.title = `${accountName(me.account.account_id)} | ${enumLabel("interface", iface)}`;
    setFavicon(iface);
  }, [me, iface, accountName, enumLabel]);
  const [ownOpen, setOwnOpen] = useState(false);
  const [ownMax, setOwnMax] = useState(false);
  const panelMax = panel?.setMax ? !!panel.max : ownMax;
  const setPanelMax = panel?.setMax || setOwnMax;
  const [panelWidth, setPanelWidth] = useState(380);
  const [ownTab, setOwnTab] = useState(panelTabs[0].key);
  const panelOpen = panel ? panel.open : ownOpen;
  const setPanelOpen = panel ? panel.setOpen : setOwnOpen;
  const panelTab = panel ? panel.tab : ownTab;
  const setPanelTab = panel ? panel.setTab : setOwnTab;
  const [online, setOnline] = useState(true);

  useEffect(() => {
    api<Me>("/api/me")
      .then((m) => (m.account.interface !== iface ? navigate(homePath(m.account), { replace: true }) : setMe(m)))
      .catch((e: ApiError) => e.status === 401 && navigate("/login", { replace: true }));
    api<Notifications>("/api/notifications").then(setNotes).catch(() => undefined);
  }, [iface, navigate]);

  useEffect(() => {
    if (!panelMax) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.querySelector(".compare")) setPanelMax(false); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [panelMax, setPanelMax]);

  function startResize(e: React.MouseEvent) {
    const startX = e.clientX, startW = panelWidth;
    const move = (ev: MouseEvent) => setPanelWidth(Math.min(900, Math.max(300, startW + startX - ev.clientX)));
    const up = () => { document.removeEventListener("mousemove", move); document.removeEventListener("mouseup", up); };
    document.addEventListener("mousemove", move);
    document.addEventListener("mouseup", up);
  }

  if (!me) return <div className="boot" />;
  const a = me.account;
  const base = iface === "ASSISTANT" ? "/assistant" : "/platform";
  const known = item === undefined || extraItems.includes(item) || me.menu.some((g) => g.items.includes(item));
  const badge = (it: string) => (badges[it] || 0) + notes.todo.filter((n) => BADGE_STAGES[it]?.includes(n.workflow_stage)).length
    + (iface === "PLATFORM" ? notes.messages.filter((m) => m.to === it).length : 0);
  const signOut = () => { session.clear(); navigate("/login"); };

  return (
    <div className={`shell ${collapsed ? "collapsed" : ""}`}>
      <header className="topbar">
        <div className="tb-left">
          <button className="icon-btn" data-tip={t(collapsed ? "topbar.sidebar_open" : "topbar.sidebar_close")}
            onClick={() => setCollapsed(!collapsed)}>
            <i className="ti ti-layout-sidebar" aria-hidden="true" />
          </button>
          <NavLink to={base}><Logo iface={iface} /></NavLink>
          {a.party === "VS" || a.party === "KM" ? (
            <Dropdown label={<>{enumLabel("department", a.department === "RC_KM" ? "RC_FCC" : a.department)}<i className="ti ti-chevron-down caret" aria-hidden="true" /></>}>
              <button className="mi">{enumLabel("department", "RC_FCC")}<i className="ti ti-check end" aria-hidden="true" /></button>
              <button className="mi off">{t("topbar.other_value_streams")}<span className="end small">{t("topbar.not_connected")}</span></button>
            </Dropdown>
          ) : (
            <span className="tb-btn" style={{ cursor: "default" }}>{enumLabel("department", a.department)}</span>
          )}
          <Dropdown tip={t("account.title")} label={
            <span className="acct">
              <span className="avatar sm">{accountName(a.account_id).slice(0, 1)}</span>
              {accountName(a.account_id)}
              <span className={`dot ${online ? "on" : "off"}`} />
            </span>
          }>
            <button className="mi" onClick={() => setOnline(true)}><span className="dot on" />{t("account.online")}</button>
            <button className="mi" onClick={() => setOnline(false)}><span className="dot off" />{t("account.offline")}</button>
            <hr className="sep" />
            <button className="mi" onClick={signOut}><i className="ti ti-switch-horizontal" aria-hidden="true" />{t("account.switch_role")}</button>
            <button className="mi" onClick={signOut}><i className="ti ti-logout" aria-hidden="true" />{t("account.sign_out")}</button>
          </Dropdown>
          <Bell notes={notes} platform={iface === "PLATFORM"} />
          <Inbox notes={notes} party={a.party || "BU"} base={base} />
        </div>
        <div className="tb-right">
          <button className={`icon-btn ${panelOpen ? "active" : ""}`} data-tip={t(panelOpen ? "topbar.panel_hide" : "topbar.panel_show")}
            onClick={() => { setPanelOpen(!panelOpen); setPanelMax(false); }}>
            <i className="ti ti-layout-sidebar-right" aria-hidden="true" />
          </button>
          <LanguageSelect />
          <Dropdown tip={t("topbar.style")} label={<><i className="ti ti-sun" aria-hidden="true" />{t("topbar.style_light")}<i className="ti ti-chevron-down caret" aria-hidden="true" /></>}>
            <button className="mi"><i className="ti ti-sun" aria-hidden="true" />{t("topbar.style_light")}<i className="ti ti-check end" aria-hidden="true" /></button>
            <ExtItem icon="moon" label={t("topbar.style_dark")} />
          </Dropdown>
        </div>
      </header>

      <aside className="sidebar">
        {iface === "ASSISTANT" && (
          <NavLink to={`${base}/new_question`} className="new-btn"><i className="ti ti-plus" aria-hidden="true" />{t("menu.new_question")}</NavLink>
        )}
        {me.menu.map((g, i) => (
          <nav key={i} className="menu-group">
            {g.group && <div className="group-title">{t(`group.${g.group}`)}</div>}
            {g.items.filter((it) => it !== "new_question").map((it) => (
              <NavLink key={it} to={`${base}/${it}`} className="menu-item">
                {ITEM_ICONS[it] && <i className={`ti ti-${ITEM_ICONS[it]}`} aria-hidden="true" />}
                {t(`menu.${it}`)}
                {badge(it) > 0 && <span className="badge">{badge(it)}</span>}
              </NavLink>
            ))}
          </nav>
        ))}
        {sidebarExtra}
        <div className="sidebar-bottom">
          <button className="menu-item subtle" onClick={() => setHelp(true)} style={{ width: "100%" }}>
            <i className="ti ti-help-circle" aria-hidden="true" />{t("menu.help")}
          </button>
        </div>
      </aside>

      {help && me && <HelpDialog role={me.account.party || "BU"} onClose={() => setHelp(false)} />}
      <main className="centre"><div className="centre-body">{known ? render(item, me) : <h2>{t("page.not_found")}</h2>}</div><SiteFoot /></main>

      {panelOpen && (
        <aside className={`panel ${panelMax ? "max" : ""}`} style={{ width: panelWidth }}>
          {!panelMax && <div className="panel-resize" onMouseDown={startResize} />}
          <div className="panel-head">
            {panelTabs.map((p) => (
              <button key={p.key} className={`panel-tab ${p.key === panelTab ? "active" : ""}`} onClick={() => setPanelTab(p.key)}>
                {p.icon && <i className={`ti ti-${p.icon}`} style={{ fontSize: 15 }} aria-hidden="true" />}
                {t(`panel.${p.key}`)}
              </button>
            ))}
            <span className="panel-tools">
              {panelMax ? (
                // Maximised: the only way out is back to the normal layout, with the panel still open
                <button className="chip accent" onClick={() => setPanelMax(false)}>
                  <i className="ti ti-arrows-minimize" aria-hidden="true" />{t("topbar.panel_restore")}
                </button>
              ) : (
                <>
                  <button className="icon-btn" data-tip={t("topbar.panel_maximise")} onClick={() => setPanelMax(true)}>
                    <i className="ti ti-arrows-maximize" aria-hidden="true" />
                  </button>
                  <button className="icon-btn" data-tip={t("topbar.panel_hide")} onClick={() => setPanelOpen(false)}>
                    <i className="ti ti-x" aria-hidden="true" />
                  </button>
                </>
              )}
            </span>
          </div>
          {panel ? <div className="panel-body">{panel.body}</div> : <div className="panel-body muted">{t("panel.empty")}</div>}
        </aside>
      )}
    </div>
  );
}


const REMINDER_TONE: Record<string, string> = { EFFECTIVE_SOON: "ok", EXPIRY_SOON: "grey", REVIEW_DUE: "warn", REVIEW_OVERDUE: "bad" };
const INBOX_ICON: Record<string, string> = { POLICY_QUERY: "message-question", TICKET: "message-report", GAP: "help-hexagon",
  FIX_INDEX: "tool", ANSWERED: "message-check", TERM_FEEDBACK: "tag", GRAPH_FEEDBACK: "affiliate" };

/** Bell: three plainly named tabs, each with one line saying what it holds. The business units have no workflow
 * to-dos, so they see date reminders only. */
function Bell({ notes, platform }: { notes: Notifications; platform: boolean }) {
  const { t, lang, enumLabel, accountName } = useI18n();
  const navigate = useNavigate();
  const tabs = platform ? (["todo", "reminders", "activity"] as const) : (["reminders"] as const);
  const [tab, setTab] = useState<"todo" | "reminders" | "activity">(tabs[0]);
  const count = { todo: notes.todo.length, reminders: notes.reminders.length, activity: notes.activity.length };
  const title = (x: { title: string; title_zh?: string | null }) => (lang === "zh" && x.title_zh) || x.title;
  const go = (id: string) => navigate(`/platform/request?id=${id}`);
  const badge = platform ? notes.todo.length : 0;
  return (
    <Dropdown className="bell" tip={t("topbar.notifications")} label={
      <span className="tb-icon">
        <i className="ti ti-bell" aria-hidden="true" />
        {badge > 0 && <span className="bell-badge">{badge}</span>}
      </span>
    }>
      <div className="tabs" onClick={(e) => e.stopPropagation()}>
        {tabs.map((k) => (
          <button key={k} className={`tab ${tab === k ? "active" : ""}`} onClick={() => setTab(k)}>
            {t(`bell.${k}`)}{count[k] > 0 && <span className="tab-n">{count[k]}</span>}
          </button>
        ))}
      </div>
      <p className="small muted bell-hint" onClick={(e) => e.stopPropagation()}>{t(`bell.${tab}_hint`)}</p>
      <div className="bell-list">
        {count[tab] === 0 ? <p className="muted pad">{t("bell.empty")}</p>
          : tab === "todo" ? notes.todo.map((n, i) => (
            <button key={n.request_id + i} className="mi wrap note" onClick={() => go(n.request_id)}>
              <span className="note-tags"><span className={`stag ${n.kind === "CORRECTION" ? "warn" : n.status === "RETURNED" ? "bad" : n.status === "DRAFT" ? "grey" : "info"}`}>{enumLabel("request_status", n.status)}</span>
                <span className="small muted">{n.request_id}</span></span>
              <span>{title(n)}</span>
            </button>))
          : tab === "reminders" ? notes.reminders.map((n, i) => (
            <button key={i} className="mi wrap note" onClick={() => navigate(platform ? `/platform/asset_catalogue?q=${n.asset_id}` : "/assistant/policy_updates")}>
              <span className="note-tags"><span className={`stag ${REMINDER_TONE[n.kind]}`}>{enumLabel("reminder_kind", n.kind)}</span>
                <span className="small muted">{n.date}</span></span>
              <span>{title(n)} <span className="small muted">{n.asset_id} v{n.version_number}</span></span>
            </button>))
          : notes.activity.map((n, i) => (
            <button key={i} className="mi wrap note" onClick={() => go(n.request_id)}>
              <span className="note-tags"><span className={`stag ${n.action === "RETURN" || n.action === "RECALL" ? "bad" : "ok"}`}>{enumLabel("workflow_action", n.action)}</span>
                <span className="small muted">{n.request_id} · {n.date}</span></span>
              <span>{title(n)}</span>
              <span className="small muted">{t("bell.activity_line", { who: accountName(n.actor_account), action: enumLabel("workflow_action", n.action), stage: enumLabel("workflow_stage", n.stage) })}</span>
            </button>))}
      </div>
    </Dropdown>
  );
}

/** Consultations and feedback from the business units, kept apart from the workflow to-dos in the bell. */
function Inbox({ notes, party, base }: { notes: Notifications; party: string; base: string }) {
  const { t, enumLabel } = useI18n();
  const navigate = useNavigate();
  const n = notes.messages.length;
  return (
    <Dropdown className="bell" tip={t("inbox.title")} label={
      <span className="tb-icon">
        <i className="ti ti-message-circle" aria-hidden="true" />
        {n > 0 && <span className={`bell-badge ${party === "BU" ? "soft" : ""}`}>{n}</span>}
      </span>
    }>
      <div className="inbox-head" onClick={(e) => e.stopPropagation()}><b>{t("inbox.title")}</b>
        <p className="small muted">{t(`inbox.hint_${party}`)}</p></div>
      <div className="bell-list">
        {n === 0 ? <p className="muted pad">{t("bell.empty")}</p> : notes.messages.map((m, i) => (
          <button key={m.kind + m.id + i} className="mi wrap note" onClick={() => navigate(`${base}/${m.to}`)}>
            <span className="note-tags"><span className="stag info"><i className={`ti ti-${INBOX_ICON[m.kind] || "message"}`} aria-hidden="true" />{enumLabel("inbox_kind", m.kind)}</span>
              <span className="small muted">{m.date}</span></span>
            <span className="clamp2">{m.text}</span>
          </button>
        ))}
      </div>
    </Dropdown>
  );
}

const HELP_TABS = ["start", "examples", "build", "about", "support"] as const;
const EXAMPLES: Record<string, number> = { BU: 5, VS: 6, KM: 6, TT: 6 };
export const GITHUB_URL = "https://github.com/CodeWithVibe";
export const GITHUB_REPO_URL = `${GITHUB_URL}/provena`;     // the project repository; the profile stays the contact address
const GITHUB_LABEL = GITHUB_URL.replace("https://", "");

/** Help: getting started, features, building your own, about and contact. */
function HelpDialog({ role, onClose }: { role: string; onClose: () => void }) {
  const { t, lang } = useI18n();
  const [tab, setTab] = useState<(typeof HELP_TABS)[number]>("start");
  const doc = (name: string) => `${GITHUB_REPO_URL}/blob/main/docs/${name}${lang === "zh" ? ".zh-CN" : ""}.md`;
  const ext = (href: string, label: string) => <a href={href} target="_blank" rel="noreferrer">{label} <i className="ti ti-external-link" aria-hidden="true" /></a>;
  const split = (k: string) => { const v = t(k); const i = v.search(new RegExp(`[${t("punct.colon").trim()}:]`)); return i > 0 ? <><b>{v.slice(0, i)}</b>{v.slice(i)}</> : v; };
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal help-modal" onClick={(e) => e.stopPropagation()}>
        <div className="row-between"><h3>{t("help.title")}</h3>
          <button className="icon-btn" onClick={onClose} aria-label={t("button.cancel")}><i className="ti ti-x" aria-hidden="true" /></button></div>
        <div className="tabs help-tabs">
          {HELP_TABS.map((x) => <button key={x} className={`tab ${tab === x ? "active" : ""}`} onClick={() => setTab(x)}>{t(`help.tab_${x}`)}</button>)}
        </div>
        {tab === "start" && <><p>{t(`help.start_${role}`)}</p>
          <ul>{[1, 2, 3, 4].map((i) => <li key={i}>{t(`help.start_${role}_${i}`)}</li>)}</ul>
          <p>{ext(doc("README"), t("help.more_docs"))}</p></>}
        {tab === "examples" && <ul className="help-list">{Array.from({ length: EXAMPLES[role] || 0 }, (_, i) => <li key={i}>{split(`help.ex_${role}_${i + 1}`)}</li>)}</ul>}
        {tab === "examples" && <p>{ext(doc("user-guide"), t("help.more_guide"))}</p>}
        {tab === "build" && <><p>{t("help.build")}</p><p>{ext(doc("build-your-own"), t("help.more_build"))}</p></>}
        {tab === "about" && <><p>{t("help.about")}</p><p>{t("app.simulation_notice")}</p><p>{t("app.licence_notice")}</p>
          <p>{ext(`${GITHUB_REPO_URL}${lang === "zh" ? "/blob/main/README.zh-CN.md" : ""}`, t("help.more_project"))}</p></>}
        {tab === "support" && <><p>{t("help.contact")}</p>
          <p><a href={GITHUB_URL} target="_blank" rel="noreferrer"><i className="ti ti-brand-github" aria-hidden="true" /> {GITHUB_LABEL}</a></p></>}
      </div>
    </div>
  );
}
