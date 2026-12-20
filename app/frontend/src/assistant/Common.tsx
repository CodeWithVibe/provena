// Small pieces shared by the assistant: the one way a document is named, hover cards that float above
// everything (so they never push the page or add a scroll bar), a "more actions" menu and a short notice.
import { ReactNode, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router-dom";
import { useI18n } from "../i18n";

export type DocRef = {
  title_en: string; title_zh?: string | null; version_number?: string | null; clause_no?: string | null;
  asset_id?: string; internal?: boolean;
};

/** "Customer Due Diligence Procedure v3.1 clause 3.2": document icon, bold title, version, clause. */
export function docText(d: DocRef, lang: string, t: (k: string, v?: Record<string, string>) => string) {
  const title = lang === "zh" && d.title_zh ? d.title_zh : d.title_en;
  const internal = d.internal ?? (d.asset_id ? d.asset_id.startsWith("INT-") : true);
  const where = d.clause_no ? (internal || /^[\d.]+$/.test(d.clause_no) ? t("doc.clause", { n: d.clause_no }) : d.clause_no) : "";
  return { title, version: d.version_number ? `v${d.version_number}` : "", where };
}

export function DocName({ d, onClick, small }: { d: DocRef; onClick?: () => void; small?: boolean }) {
  const { t, lang } = useI18n();
  const { title, version, where } = docText(d, lang, t);
  return (
    <span className={`doc-name ${onClick ? "link" : ""} ${small ? "small" : ""}`} onClick={onClick}>
      <i className="ti ti-file-text" aria-hidden="true" />
      <strong>{title}</strong>
      {version && <span className="doc-ver">{version}</span>}
      {where && <span className="doc-where">{where}</span>}
    </span>
  );
}

/** Wraps an inline element; on hover shows a card fixed to the viewport, clamped to the window edges. */
export function Hover({ children, card, className = "", onClick }: {
  children: ReactNode; card: ReactNode; className?: string; onClick?: () => void;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const show = () => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const w = 330;
    const left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8));
    const below = r.bottom + 6;
    setPos({ left, top: below + 180 > window.innerHeight ? Math.max(8, r.top - 186) : below });
  };
  return (
    <span ref={ref} className={className} onMouseEnter={show} onMouseLeave={() => setPos(null)}
      onClick={() => { setPos(null); onClick?.(); }}>
      {children}
      {pos && createPortal(<div className="float-card" style={{ left: pos.left, top: pos.top }}>{card}</div>, document.body)}
    </span>
  );
}

/** "More actions" button that opens a small menu; closes on outside click. */
export function MoreMenu({ children, className = "" }: { children: (close: () => void) => ReactNode; className?: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  return (
    <div className={`more ${open ? "open" : ""} ${className}`} ref={ref} onClick={(e) => { e.preventDefault(); e.stopPropagation(); }}>
      <button className="more-btn" aria-label={t("history.more")} onClick={() => setOpen(!open)}>
        <i className="ti ti-dots" aria-hidden="true" />
      </button>
      {open && <div className="menu-pop more-pop">{children(() => setOpen(false))}</div>}
    </div>
  );
}

/** A short notice at the bottom of the window. */
export function useToast(): [ReactNode, (msg: string) => void] {
  const [msg, setMsg] = useState("");
  const timer = useRef<number>();
  const show = (m: string) => {
    setMsg(m);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setMsg(""), 1800);
  };
  return [msg ? createPortal(<div className="toast">{msg}</div>, document.body) : null, show];
}

/** A full-screen layer (original comparison, maximised panel) kept in the address, so the browser's
 *  Back button closes it and returns to the page underneath, with the side panel as it was. */
export function useOverlay(key: string): [boolean, () => void, () => void] {
  const location = useLocation();
  const navigate = useNavigate();
  const params = new URLSearchParams(location.search);
  const isOpen = params.get(key) === "1";
  const open = () => {
    if (isOpen) return;
    params.set(key, "1");
    navigate({ pathname: location.pathname, search: params.toString() }, { state: { overlay: key } });
  };
  const close = () => {
    if (!isOpen) return;
    if ((location.state as { overlay?: string } | null)?.overlay === key) { navigate(-1); return; }
    params.delete(key);
    navigate({ pathname: location.pathname, search: params.toString() }, { replace: true });
  };
  return [isOpen, open, close];
}

/** Filled marks for "on" states (the icon font has outline icons only). */
export function StarOn() {
  return <svg className="mark-on star" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 17.75l-6.17 3.24 1.18-6.87-5-4.86 6.9-1 3.09-6.26 3.09 6.26 6.9 1-5 4.86 1.18 6.87z" fill="currentColor" /></svg>;
}
export function HeartOn() {
  return <svg className="mark-on heart" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 20.5l-7.5-7.4A4.9 4.9 0 0 1 12 6.6a4.9 4.9 0 0 1 7.5 6.5z" fill="currentColor" /></svg>;
}
