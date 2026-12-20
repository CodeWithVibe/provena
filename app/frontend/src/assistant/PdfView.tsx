// Original page of a citation with the cited passage marked in highlighter yellow.
// Only single pages are fetched, with the account's token; the server checks classification first
// and never sends the whole document.
import { useEffect, useRef, useState } from "react";
import * as pdfjs from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { session } from "../api";
import { useI18n } from "../i18n";
import { DocName } from "./Common";
import type { Cite, Rect } from "./types";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

type PageDoc = { doc: pdfjs.PDFDocumentProxy; pages: number };
const cache = new Map<string, Promise<PageDoc>>();

function loadPage(versionId: string, page: number): Promise<PageDoc> {
  const key = `${versionId}#${page}`;
  if (!cache.has(key)) {
    const p = fetch(`/api/assistant/sources/${encodeURIComponent(versionId)}/page/${page}`, {
      headers: { Authorization: `Bearer ${session.get()}` },
    }).then(async (r) => {
      if (!r.ok) throw new Error(String(r.status));
      const pages = Number(r.headers.get("X-Page-Count") || "1");
      const doc = await pdfjs.getDocument({ data: new Uint8Array(await r.arrayBuffer()) }).promise;
      return { doc, pages };
    });
    p.catch(() => cache.delete(key));
    cache.set(key, p);
  }
  return cache.get(key)!;
}

/** Renders one page. width: CSS pixels to fit; or zoom: 1 = 100% of the printed size. */
export function PdfView({ versionId, rects, page, width, zoom, onPages, onClick }: {
  versionId: string; rects: Rect[] | null; page: number; width?: number; zoom?: number;
  onPages?: (n: number) => void; onClick?: () => void;
}) {
  const { t } = useI18n();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<"loading" | "ok" | "missing">("loading");
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const pageRects = (rects || []).filter((r) => r.page === page);

  useEffect(() => {
    let cancelled = false;
    let task: { cancel: () => void; promise: Promise<void> } | null = null;
    setState("loading");
    loadPage(versionId, page)
      .then(async ({ doc, pages }) => {
        onPages?.(pages);
        const p = await doc.getPage(1);
        if (cancelled || !canvas.current) return;
        const base = p.getViewport({ scale: 1 });
        const cssW = width ?? base.width * (96 / 72) * (zoom ?? 1);
        const ratio = window.devicePixelRatio || 1;
        const vp = p.getViewport({ scale: (cssW / base.width) * ratio });
        canvas.current.width = vp.width;
        canvas.current.height = vp.height;
        const cssH = (vp.height / vp.width) * cssW;
        canvas.current.style.width = `${cssW}px`;
        canvas.current.style.height = `${cssH}px`;
        setSize({ w: cssW, h: cssH });
        task = p.render({ canvasContext: canvas.current.getContext("2d")!, viewport: vp }) as unknown as typeof task;
        await task!.promise;
        if (!cancelled) setState("ok");
      })
      .catch(() => !cancelled && setState("missing"));
    return () => {
      cancelled = true;
      task?.cancel();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [versionId, page, width, zoom]);

  if (state === "missing") return <p className="muted small">{t("source.local_only")}</p>;
  return (
    // The frame takes the canvas size, so the yellow marks stay on the text at any panel width or zoom
    <div className={`pdf-page ${onClick ? "clickable" : ""}`} style={size ? { width: size.w, height: size.h } : undefined} onClick={onClick}>
      {state === "loading" && <p className="muted small pad">{t("source.loading")}</p>}
      <canvas ref={canvas} />
      {state === "ok" && pageRects.map((r, i) => (
        <span key={i} className="pdf-mark" style={{
          left: `${(r.x0 / r.page_w) * 100 - 0.6}%`, top: `${(r.top / r.page_h) * 100 - 0.3}%`,
          width: `${((r.x1 - r.x0) / r.page_w) * 100 + 1.2}%`, height: `${((r.bottom - r.top) / r.page_h) * 100 + 0.6}%`,
        }} />
      ))}
    </div>
  );
}

/** Full view: cited passage on the left, the original page at a readable size on the right, with zoom and
 *  one or two pages either side. */
export function CompareView({ c, onClose }: { c: Cite; onClose: () => void }) {
  const { t } = useI18n();
  const [page, setPage] = useState(c.page);
  const [zoom, setZoom] = useState(1);
  const [pages, setPages] = useState(c.page);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  const min = Math.max(1, c.page - 2), max = Math.min(pages, c.page + 2);
  return (
    <div className="compare" role="dialog">
      <div className="compare-head">
        <DocName d={c} />
        <span className="compare-tools">
          <button className="icon-btn" disabled={page <= min} data-tip={t("source.prev_page")} onClick={() => setPage(page - 1)}><i className="ti ti-chevron-left" aria-hidden="true" /></button>
          <span className="small muted">{t("source.page_of", { n: String(page), m: String(pages) })}</span>
          <button className="icon-btn" disabled={page >= max} data-tip={t("source.next_page")} onClick={() => setPage(page + 1)}><i className="ti ti-chevron-right" aria-hidden="true" /></button>
          <span className="seg">
            {[1, 1.5, 2].map((z) => <button key={z} className={z === zoom ? "on" : ""} onClick={() => setZoom(z)}>{z * 100}%</button>)}
          </span>
          <button className="chip accent big" onClick={onClose}><i className="ti ti-x" aria-hidden="true" />{t("source.close")}</button>
        </span>
      </div>
      <div className="compare-body">
        <section className="compare-left">
          <h4>{t("source.passage")}</h4>
          <blockquote className="quote"><mark>{c.text.replace(/^[^|]*\| /, "")}</mark></blockquote>
        </section>
        <section className="compare-right">
          <PdfView versionId={c.version_id} rects={page === c.page ? c.bbox : null} page={page} zoom={zoom} onPages={setPages} />
        </section>
      </div>
    </div>
  );
}

/** Renders one page of a whole PDF held in the browser (an uploaded file that is not yet a version). */
export function FilePdfView({ doc, page, width, zoom }: { doc: pdfjs.PDFDocumentProxy; page: number; width?: number; zoom?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let cancelled = false;
    let task: { cancel: () => void; promise: Promise<void> } | null = null;
    doc.getPage(page).then((p) => {
      if (cancelled || !canvas.current) return;
      const base = p.getViewport({ scale: 1 });
      const cssW = width ?? base.width * (96 / 72) * (zoom ?? 1);
      const ratio = window.devicePixelRatio || 1;
      const vp = p.getViewport({ scale: (cssW / base.width) * ratio });
      canvas.current.width = vp.width;
      canvas.current.height = vp.height;
      canvas.current.style.width = `${cssW}px`;
      canvas.current.style.height = `${(vp.height / vp.width) * cssW}px`;
      task = p.render({ canvasContext: canvas.current.getContext("2d")!, viewport: vp }) as unknown as typeof task;
      task!.promise.catch(() => undefined);       // a re-render cancels the previous one
    }).catch(() => undefined);
    return () => { cancelled = true; task?.cancel(); };
  }, [doc, page, width, zoom]);
  return <div className="pdf-page"><canvas ref={canvas} /></div>;
}

/** Opens a PDF from bytes; null while loading, "error" when the file is not a readable PDF. */
export function openPdf(bytes: ArrayBuffer): Promise<pdfjs.PDFDocumentProxy> {
  return pdfjs.getDocument({ data: new Uint8Array(bytes) }).promise;
}
