// Graph tab: the one-hop relationships of the current term (at most eight neighbours, reviewed links first),
// with a key at the bottom, a source line for the selected relationship, and yellow rings on what the answer used.
// Full-screen 3D explorer of all reviewed concept relationships.
import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { useI18n } from "../i18n";
import { DocName, DocRef } from "./Common";
import type { ClauseRef } from "./SidePanel";

type GNode = {
  entity_id: string; type: string; domain_class?: string; name_en?: string; name_zh?: string; region?: string[];
  clause_no?: string; title_en?: string; title_zh?: string; version_number?: string; version_id?: string;
};
type Basis = (DocRef & { version_id: string }) | null;
type GEdge = { from: string; to: string; rel: string; curated: boolean; basis: Basis; locator?: string };
type Label = { en: string; zh: string };
type Labels = { classes: Record<string, Label>; relationships: Record<string, Label> };
type GraphData = { focus: string; nodes: GNode[]; edges: GEdge[]; labels: Labels; reviewed: string | null };

const PALETTE = ["#378ADD", "#1D9E75", "#D97757", "#8E6CC9", "#C9A227", "#D6453D", "#4A9BA8", "#7A8B99", "#B05C8A", "#5E7D3A"];
const cls = (n: GNode) => n.domain_class || n.type;

/** Two short lines for a node: name, then version/clause or region. */
function nodeLines(n: GNode, lang: string, t: (k: string, v?: Record<string, string>) => string, enumLabel: (e: string, c: string) => string, full = false): [string, string] {
  const cut = (s: string, k: number) => (!full && s.length > k ? `${s.slice(0, k - 1)}…` : s);
  if (n.type === "Term") {
    const name = ((lang === "zh" ? n.name_zh : n.name_en) || n.entity_id).replace(/[\uFF08(].*[)\uFF09]$/, "");
    const reg = (n.region || []).filter((r) => r !== "ALL");
    return [cut(name, lang === "zh" ? 9 : 22), reg.length ? reg.map((r) => enumLabel("region", r)).join(t("punct.list_sep")) : ""];
  }
  const title = (lang === "zh" && n.title_zh ? n.title_zh : n.title_en || n.name_en || n.entity_id.replace(/^[A-Z]+:/, "")) as string;
  const where = n.clause_no ? (/^[\d.]+$/.test(n.clause_no) ? t("doc.clause", { n: n.clause_no }) : n.clause_no) : "";
  return [cut(title, lang === "zh" ? 9 : 22), [n.version_number ? `v${n.version_number}` : "", where].filter(Boolean).join(" ")];
}

function Marks({ classes, labels, lang, dark }: { classes: string[]; labels: Labels; lang: string; dark?: boolean }) {
  const { t } = useI18n();
  return (
    <div className={`graph-marks ${dark ? "dark" : ""}`}>
      <span className="mk-title">{t("graph.legend")}</span>
      <span><svg width="12" height="12"><circle cx="6" cy="6" r="5" fill="#7A8B99" /></svg>{t("graph.mark_node")}</span>
      <span className="mk-sep" />
      <span><svg width="22" height="10"><line x1="1" y1="5" x2="21" y2="5" stroke="currentColor" strokeWidth="1.5" /></svg>{t("graph.mark_edge")}</span>
      <span className="mk-sep" />
      <span><svg width="22" height="10"><line x1="1" y1="5" x2="21" y2="5" stroke="currentColor" strokeWidth="1.5" strokeDasharray="3 3" /></svg>{t("graph.mark_auto")}</span>
      {!dark && <><span className="mk-sep" /><span><svg width="14" height="14"><circle cx="7" cy="7" r="5" fill="none" stroke="#E3B341" strokeWidth="2.5" /></svg>{t("graph.mark_answer")}</span></>}
      <span className="mk-sep" />
      <span className="mk-colour">{t("graph.mark_colour")}</span>
      {classes.map((c, i) => (
        <span key={c}><span className="g-dot" style={{ background: PALETTE[i % PALETTE.length] }} />{labels.classes[c]?.[lang as "en" | "zh"] || c}</span>
      ))}
    </div>
  );
}

export function GraphView({ focus, onFocus, onClause, inAnswer, foot }: {
  focus: string | null; onFocus: (id: string) => void; onClause: (c: ClauseRef) => void; inAnswer: Set<string>;
  foot?: (about: string, reviewed: string | null) => React.ReactNode;
}) {
  const { t, lang, enumLabel } = useI18n();
  const [data, setData] = useState<GraphData | null>(null);
  const [sel, setSel] = useState<number | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [three, setThree] = useState(false);

  useEffect(() => {
    setData(null);
    if (focus) api<GraphData>(`/api/assistant/graph?focus=${encodeURIComponent(focus)}`)
      .then((d) => { setData(d); setSel(d.edges.length ? 0 : null); })     // open with the strongest relationship selected
      .catch(() => setData(null));
  }, [focus]);

  if (!focus) return <p className="muted">{t("graph.none")}</p>;
  if (!data) return <p className="muted">{t("source.loading")}</p>;
  const byId = Object.fromEntries(data.nodes.map((n) => [n.entity_id, n]));
  const others = data.nodes.filter((n) => n.entity_id !== focus);
  const classes = [...new Set(data.nodes.map(cls))];
  const colour = (n: GNode) => PALETTE[classes.indexOf(cls(n)) % PALETTE.length];
  const W = 380, H = 380, R = 132, cx = W / 2, cy = H / 2 - 4;
  const pos: Record<string, [number, number]> = { [focus]: [cx, cy] };
  others.forEach((n, i) => {
    const a = (2 * Math.PI * i) / Math.max(others.length, 1) - Math.PI / 2;
    pos[n.entity_id] = [cx + R * Math.cos(a), cy + R * Math.sin(a)];
  });
  const relName = (e: GEdge) => data.labels.relationships[e.rel]?.[lang as "en" | "zh"] || e.rel;
  const name = (id: string) => nodeLines(byId[id], lang, t, enumLabel, true).filter(Boolean).join(" ");
  const e = sel !== null ? data.edges[sel] : null;
  const title = t("graph.title", { name: nodeLines(byId[focus], lang, t, enumLabel)[0] });
  const openNode = (n: GNode) => {
    if (n.type === "Term") onFocus(n.entity_id);
    else if (n.type === "Clause" && n.version_id && n.clause_no) onClause({ version_id: n.version_id, clause_no: n.clause_no });
  };

  return (
    <div className="graph-tab">
      <div className="graph-head">
        <strong>{title}</strong>
      </div>
      <div className="meta-2 graph-counts"><span>{t("graph.counts", { n: String(data.nodes.length), m: String(data.edges.length) })}</span></div>
      <div className="graph-canvas">
      <button className="chip accent graph-3d-btn" onClick={() => setThree(true)}><i className="ti ti-3d-cube-sphere" aria-hidden="true" />{t("graph.fullscreen_3d")}</button>
      <svg viewBox={`0 0 ${W} ${H}`} className="graph-svg">
        {data.edges.map((g, i) => {
          const [x1, y1] = pos[g.from] || [cx, cy], [x2, y2] = pos[g.to] || [cx, cy];
          const on = sel === i, hot = hover === `e${i}`;
          return (
            <g key={i} className="g-edge" onClick={() => setSel(i)} onMouseEnter={() => setHover(`e${i}`)} onMouseLeave={() => setHover(null)}>
              <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={on ? "#185FA5" : hot ? "#378ADD" : "rgba(0,0,0,0.28)"}
                strokeWidth={on ? 2.6 : hot ? 2.2 : 1.2} strokeDasharray={g.curated ? undefined : "4 4"} />
              <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="transparent" strokeWidth={14} />
              <text x={(x1 + x2) / 2} y={(y1 + y2) / 2 - 4} className={`g-rel ${on || hot ? "on" : ""}`}>{relName(g)}</text>
              {hot && !on && <text x={(x1 + x2) / 2} y={(y1 + y2) / 2 + 10} className="g-hint">{t("graph.click_view")}</text>}
            </g>
          );
        })}
        {data.nodes.map((n) => {
          const [x, y] = pos[n.entity_id];
          const centre = n.entity_id === focus;
          const [l1, l2] = nodeLines(n, lang, t, enumLabel);
          const r = centre ? 13 : hover === n.entity_id ? 11 : 9;
          return (
            <g key={n.entity_id} className="g-node" onClick={() => !centre && openNode(n)}
              onMouseEnter={() => setHover(n.entity_id)} onMouseLeave={() => setHover(null)}>
              {inAnswer.has(n.entity_id) && <circle cx={x} cy={y} r={r + 5} fill="none" stroke="#E3B341" strokeWidth={3} />}
              <circle cx={x} cy={y} r={r} fill={colour(n)} stroke="#fff" strokeWidth={2} />
              <text x={x} y={y + r + 13} className={centre ? "g-label strong" : "g-label"}>{l1}</text>
              {l2 && <text x={x} y={y + r + 25} className="g-label sub">{l2}</text>}
              {!centre && hover === n.entity_id && <text x={x} y={y - r - 6} className="g-hint">{t("graph.click_view")}</text>}
            </g>
          );
        })}
      </svg>
      </div>
      <div className="graph-sel">
        {e ? (
          <>
            <div><span className="term-label">{t("graph.mark_edge")}</span>
              {t("graph.selected_value", { a: name(e.from), b: name(e.to), rel: relName(e) })}</div>
            <div className="graph-basis"><span className="term-label">{t("graph.basis")}</span>
              {e.basis ? <DocName d={e.basis} onClick={() => e.basis?.clause_no && onClause({ version_id: e.basis.version_id, clause_no: e.basis.clause_no })} />
                : <span className="muted">{t("graph.auto_basis")}</span>}
              <span className={`mtag ${e.curated ? "ok" : ""}`}>{t(e.curated ? "graph.mark_curated" : "graph.mark_auto")}</span>
            </div>
          </>
        ) : <span className="muted">{t("graph.click_edge")}</span>}
      </div>
      <Marks classes={classes} labels={data.labels} lang={lang} />
      {foot?.(e ? t("graph.selected_value", { a: name(e.from), b: name(e.to), rel: relName(e) }) : title, data.reviewed)}
      {three && <Graph3D focus={focus} onClose={() => setThree(false)} />}
    </div>
  );
}

type C3Node = { id: string; name: string; c: string; focus: boolean; x?: number; y?: number; z?: number };
type C3Data = { nodes: GNode[]; edges: { from: string; to: string; rel: string; basis: Basis }[]; labels: Labels };

function Graph3D({ focus, onClose }: { focus: string; onClose: () => void }) {
  const { t, lang, enumLabel } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  const graph = useRef<any>(null); // eslint-disable-line @typescript-eslint/no-explicit-any
  const [data, setData] = useState<C3Data | null>(null);
  const [picked, setPicked] = useState<string>(focus);
  const [q, setQ] = useState("");

  useEffect(() => {
    let alive = true;
    Promise.all([import("3d-force-graph"), api<C3Data>("/api/assistant/graph/concepts")]).then(([mod, d]) => {
      if (!alive || !ref.current) return;
      setData(d);
      const classes = [...new Set(d.nodes.map(cls))];
      const ForceGraph3D = mod.default as unknown as () => (el: HTMLElement) => any; // eslint-disable-line @typescript-eslint/no-explicit-any
      graph.current = ForceGraph3D()(ref.current)
        .backgroundColor("#0b1626")
        .showNavInfo(false)
        .width(window.innerWidth).height(window.innerHeight)
        .graphData({ nodes: d.nodes.map((n) => ({ id: n.entity_id, name: nodeLines(n, lang, t, enumLabel).filter(Boolean).join(" "), c: cls(n), focus: n.entity_id === focus })),
                     links: d.edges.map((e) => ({ source: e.from, target: e.to, rel: d.labels.relationships[e.rel]?.[lang as "en" | "zh"] || e.rel })) })
        .nodeLabel((n: C3Node) => `${n.name} | ${d.labels.classes[n.c]?.[lang as "en" | "zh"] || n.c}<br/><span style="color:#8CC4FF">${t("graph.click_view")}</span>`)
        .nodeVal((n: C3Node) => (n.focus ? 10 : 3))
        .nodeColor((n: C3Node) => (n.focus ? "#FBF0C0" : PALETTE[classes.indexOf(n.c) % PALETTE.length]))
        .nodeOpacity(0.95)
        .linkLabel("rel")
        .linkColor(() => "rgba(140,180,230,0.35)")
        .linkDirectionalParticles(2)
        .linkDirectionalParticleSpeed(0.006)
        .linkDirectionalParticleWidth(1.6)
        .onNodeClick((n: C3Node) => { setPicked(n.id); centre(n); });
      setTimeout(() => {
        const f = graph.current?.graphData().nodes.find((n: C3Node) => n.id === focus);
        if (f) centre(f);
      }, 1500);
    });
    return () => {
      alive = false;
      graph.current?._destructor?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus, lang]);

  function centre(n: C3Node) {
    const d = 260, r = 1 + d / Math.hypot(n.x || 1, n.y || 1, n.z || 1);
    graph.current?.cameraPosition({ x: (n.x || 0) * r, y: (n.y || 0) * r, z: (n.z || 0) * r }, n, 1000);
  }
  function search(text: string) {
    setQ(text);
    const s = text.trim().toLowerCase();
    if (!s || !graph.current) return;
    const n = graph.current.graphData().nodes.find((x: C3Node) => x.name.toLowerCase().includes(s));
    if (n) { setPicked(n.id); centre(n); }
  }
  const node = data?.nodes.find((n) => n.entity_id === picked);
  const links = data ? data.edges.filter((e) => e.from === picked || e.to === picked).slice(0, 6) : [];
  const nm = (id: string) => { const n = data?.nodes.find((x) => x.entity_id === id); return n ? nodeLines(n, lang, t, enumLabel)[0] : id; };
  const classes = data ? [...new Set(data.nodes.map(cls))] : [];
  return (
    <div className="graph-3d">
      <div ref={ref} />
      <div className="g3-top">
        <input className="input g3-search" placeholder={t("graph.search")} value={q} onChange={(e) => search(e.target.value)} />
        <button className="graph-3d-close" onClick={onClose}><i className="ti ti-x" aria-hidden="true" />{t("graph.close")}</button>
      </div>
      {node && data && (
        <div className="g3-info">
          <strong>{nodeLines(node, lang, t, enumLabel).filter(Boolean).join(" ")}</strong>
          <div className="small muted">{data.labels.classes[cls(node)]?.[lang as "en" | "zh"] || cls(node)}</div>
          {links.map((e, i) => (
            <div key={i} className="g3-link small">
              {t("graph.selected_value", { a: nm(e.from), b: nm(e.to), rel: data.labels.relationships[e.rel]?.[lang as "en" | "zh"] || e.rel })}
              {e.basis && <div className="g3-basis"><DocName d={e.basis} small /></div>}
            </div>
          ))}
        </div>
      )}
      {data && (
        <div className="g3-bottom">
          <span className="g3-hint">{t("graph.hint_3d")}</span>
          <Marks classes={classes} labels={data.labels} lang={lang} dark />
        </div>
      )}
    </div>
  );
}
