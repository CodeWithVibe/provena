// Right-click menu of the application: the basic editing actions (cut, copy, paste, select all) only.
// The browser's own menu is not shown, so developer tools and outside services (extensions) are not offered.
import { useEffect, useState } from "react";
import { useI18n } from "../i18n";

type Field = HTMLInputElement | HTMLTextAreaElement;
type At = { x: number; y: number; field: Field | null; selected: string; block: Element | null };

const isField = (el: EventTarget | null): el is Field =>
  (el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && ["text", "search", ""].includes(el.type))) && !el.readOnly && !el.disabled;

export function EditMenu() {
  const { t } = useI18n();
  const [at, setAt] = useState<At | null>(null);
  useEffect(() => {
    const open = (e: MouseEvent) => {
      e.preventDefault();
      const field = isField(e.target) ? e.target : null;
      const selected = field ? field.value.slice(field.selectionStart ?? 0, field.selectionEnd ?? 0) : String(window.getSelection() || "");
      // The paragraph under the pointer, for "select paragraph"
      const block = field ? null : (e.target as Element | null)?.closest?.("li, p, blockquote, h1, h2, h3, h4, .update-title, .change, .related-q, .term-row, .hist-title, .q-bubble") || null;
      setAt({ x: Math.min(e.clientX, window.innerWidth - 170), y: Math.min(e.clientY, window.innerHeight - 200), field, selected, block });
    };
    const close = () => setAt(null);
    document.addEventListener("contextmenu", open);
    document.addEventListener("click", close);
    window.addEventListener("blur", close);
    window.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("contextmenu", open);
      document.removeEventListener("click", close);
      window.removeEventListener("blur", close);
      window.removeEventListener("scroll", close, true);
    };
  }, []);
  if (!at) return null;
  const { field, selected, block } = at;
  const selectNode = (n: Node) => { const r = document.createRange(); r.selectNodeContents(n); window.getSelection()?.removeAllRanges(); window.getSelection()?.addRange(r); };
  const run = (fn: () => void | Promise<void>) => async () => { setAt(null); field?.focus(); await fn(); };
  const copy = () => navigator.clipboard?.writeText(selected);
  const items = [
    field && { icon: "cut", key: "edit.cut", on: !!selected, fn: async () => { await copy(); document.execCommand("insertText", false, ""); } },
    { icon: "copy", key: "edit.copy", on: !!selected, fn: copy },
    // insertText goes through the browser's own editing, so the page sees it as typing (and Undo works)
    field && { icon: "clipboard", key: "edit.paste", on: true, fn: async () => { const s = await navigator.clipboard?.readText(); if (s) document.execCommand("insertText", false, s); } },
    !field && block && { icon: "text-select", key: "edit.select_block", on: true, fn: () => selectNode(block) },
    { icon: "select-all", key: "edit.select_all", on: true, fn: () => {
      if (field) field.select(); else selectNode(document.querySelector(".centre") || document.body);
    } },
  ].filter(Boolean) as { icon: string; key: string; on: boolean; fn: () => void | Promise<void> }[];
  return (
    <div className="menu-pop edit-menu" style={{ left: at.x, top: at.y }} onMouseDown={(e) => e.preventDefault()}>
      {items.map((i) => (
        <button key={i.key} className="mi" disabled={!i.on} onClick={run(i.fn)}>
          <i className={`ti ti-${i.icon}`} aria-hidden="true" />{t(i.key)}
        </button>
      ))}
    </div>
  );
}
