import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Account, api, session } from "./api";
import { useI18n } from "./i18n";
import { Dropdown, GITHUB_REPO_URL, LanguageSelect, setFavicon, SiteFoot } from "./shared/Shell";

export function homePath(a: Account) {
  return a.interface === "ASSISTANT" ? "/assistant/new_question" : "/platform";
}

const TAGS = ["graphrag", "ontology", "graph", "relations", "hybrid", "metadata", "version", "lifecycle", "trace"];
const VIDEOS = [1, 2, 3, 4];
const videoSrc = (i: number) => `/videos/provena-video${i}.mp4`;
const posterSrc = (i: number) => `/videos/poster${i}.jpg`;
const num = (i: number) => String(i).padStart(2, "0");
const ICONS: Record<string, string> = {
  "cb-rm-demo": "briefcase", "ops-cdd-demo": "user-search", "fcc-vs-demo": "shield-check",
  "rc-km-demo": "books", "kde-tt-demo": "cpu",
};

export function Login() {
  const { t, enumLabel, accountName } = useI18n();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [err, setErr] = useState("");
  const [video, setVideo] = useState(0);
  const navigate = useNavigate();
  const rolesRef = useRef<HTMLDivElement>(null);
  const videosRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    document.title = t("app.name");
    setFavicon("ASSISTANT");
    api<Account[]>("/api/accounts").then(setAccounts).catch((e) => setErr(e.code));
  }, [t]);

  async function signIn(a: Account) {
    try {
      const r = await api<{ token: string; account: Account }>("/api/auth/login", {
        method: "POST", body: JSON.stringify({ account_id: a.account_id }),
      });
      session.set(r.token);
      navigate(homePath(r.account));
    } catch (e) {
      setErr((e as { code: string }).code);
    }
  }

  const visible = (a: Account) =>
    a.max_classification === "CONFIDENTIAL" ? t("login.all_levels")
      : t("login.up_to", { level: enumLabel("classification", a.max_classification) });
  useEffect(() => {      // Esc closes the video player
    if (!video) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setVideo(0); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [video]);
  const toVideos = () => videosRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });

  return (
    <div className="login">
      <header className="login-head">
        <div className="logo"><span className="mark glint"><i className="ti ti-sparkles" aria-hidden="true" /></span>{t("app.name")}</div>
        <nav className="login-links">
          <Dropdown className="login-accounts" tip={t("login.accounts_tip")}
            label={<><i className="ti ti-users" aria-hidden="true" />{t("login.accounts")}<i className="ti ti-chevron-down caret" aria-hidden="true" /></>}>
            {accounts.map((a) => (
              <button key={a.account_id} className="mi" onClick={() => signIn(a)}>
                <i className={`ti ti-${ICONS[a.account_id] || "user"}`} aria-hidden="true" />
                <span>{accountName(a.account_id)}</span><span className="end small muted">{enumLabel("interface", a.interface)}</span>
              </button>
            ))}
          </Dropdown>
          <button className="tb-btn" data-tip={t("login.video_tip")} onClick={toVideos}><i className="ti ti-player-play" aria-hidden="true" />{t("login.video_nav")}</button>
          <a className="tb-btn" data-tip={t("login.github_tip")} href={GITHUB_REPO_URL} target="_blank" rel="noreferrer"><i className="ti ti-brand-github" aria-hidden="true" />GitHub</a>
          <button className="tb-btn disabled" data-tip={t("login.sign_in_tip")}><i className="ti ti-login-2" aria-hidden="true" />{t("login.sign_in")}</button>
          <LanguageSelect />
        </nav>
      </header>

      <main className="login-main">
        <section className="hero">
          <div className="hero-text">
            <h1 className="hero-title">{t("login.hero_1")}<br />{t("login.hero_2")}<br />{t("login.hero_3")} <em className="shine">{t("login.hero_4")}</em>.
              <svg className="hero-spark" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 1 Q11.6 8.4 19 10 Q11.6 11.6 10 19 Q8.4 11.6 1 10 Q8.4 8.4 10 1Z" /></svg></h1>
            <p className="hero-intro">{t("login.intro")}</p>
            <div className="hero-tags">{TAGS.map((k) => <span key={k} className="hero-tag">{t(`login.tag_${k}`)}</span>)}</div>
            <button className="video-card" data-tip={t("login.video_tip")} onClick={toVideos}>
              <span className="video-play"><i className="ti ti-player-play" aria-hidden="true" /></span>
              <b>{t("login.video_watch")}</b>
            </button>
          </div>
          <GraphSphere labels={[1, 2, 3, 4, 5].map((i) => t(`login.orbit_${i}`))} />
        </section>

        <section className="login-section" ref={videosRef}>
          <h2 className="section-title strong">{t("login.video_short")}<span className="section-sub">{t("login.video_count")}</span></h2>
          <div className="video-grid">
            {VIDEOS.map((i) => (
              <button key={i} className="video-tile" onClick={() => setVideo(i)}>
                <span className="video-frame" style={{ backgroundImage: `url(${posterSrc(i)})` }}>
                  <span className="video-num">{num(i)}</span>
                  <span className="video-play sm"><i className="ti ti-player-play" aria-hidden="true" /></span>
                  <span className="video-len">{t(`login.video_len_${i}`)}</span></span>
                <b><span className="video-no">{num(i)}</span>{t(`login.video_${i}`)}</b>
                <span className="muted">{t(`login.video_${i}_desc`)}</span>
              </button>
            ))}
          </div>
        </section>

        <section className="login-section" ref={rolesRef}>
          <h2 className="section-title strong">{t("login.title")}</h2>
          {err && <p className="error">{t(err)}</p>}
          <div className="role-cards">
            {accounts.map((a) => (
              <button key={a.account_id} className="role-card" data-tip={t("login.no_password")} onClick={() => signIn(a)}>
                <span className={`role-icon ${a.interface === "ASSISTANT" ? "blue" : a.department === "KDE" ? "gray" : "green"}`}>
                  <i className={`ti ti-${ICONS[a.account_id] || "user"}`} aria-hidden="true" /></span>
                <span className="role-dept">{enumLabel("department", a.department).split(" / ")[0]}</span>
                <b>{t(`login.role_${a.account_id}`)}</b>
                <span className="role-desc">{t(`login.desc_${a.account_id}`)}</span>
                <span className="role-meta">{enumLabel("interface", a.interface)}</span>
                <span className="role-meta">{t("login.visible_classification")}{t("punct.colon")}{visible(a)}</span>
              </button>
            ))}
          </div>
        </section>
      </main>

      <SiteFoot />

      {video > 0 && (
        <div className="modal-back" onClick={() => setVideo(0)}>
          <div className="modal video-modal" onClick={(e) => e.stopPropagation()}>
            <div className="row-between"><h3><span className="video-no">{num(video)}</span>{t(`login.video_${video}`)}</h3>
              <button className="icon-btn" onClick={() => setVideo(0)} aria-label={t("button.cancel")}><i className="ti ti-x" aria-hidden="true" /></button></div>
            <video key={video} className="video-player" src={videoSrc(video)} poster={posterSrc(video)} controls autoPlay playsInline preload="metadata" />
            <p className="muted">{t(`login.video_${video}_desc`)}</p>
          </div>
        </div>
      )}
    </div>
  );
}

/** Rotating knowledge-graph sphere on a canvas: nebula glow, drifting stardust and sparkling stars around it,
 *  depth-shaded nodes and edges, glowing pulses with trails, and floating labels. Drag to rotate. */
function GraphSphere({ labels }: { labels: string[] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const labelsRef = useRef(labels);
  labelsRef.current = labels;
  useEffect(() => {
    const cv = ref.current!;
    const ctx = cv.getContext("2d")!;
    const N = 110, still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const rnd = (() => { let x = 7; return () => ((x = (x * 16807) % 2147483647) / 2147483647); })();
    const pts = Array.from({ length: N }, (_, i) => {
      const y = 1 - (2 * (i + 0.5)) / N, r = Math.sqrt(1 - y * y), th = i * Math.PI * (3 - Math.sqrt(5));
      return { x: Math.cos(th) * r, y, z: Math.sin(th) * r, kind: i % 9 === 0 ? 1 : i % 17 === 5 ? 2 : 0 };
    });
    const edges: [number, number][] = [];
    pts.forEach((p, i) => {
      pts.map((q, j) => ({ j, d: (p.x - q.x) ** 2 + (p.y - q.y) ** 2 + (p.z - q.z) ** 2 }))
        .filter((o) => o.j > i).sort((a, b) => a.d - b.d).slice(0, 2).forEach((o) => edges.push([i, o.j]));
    });
    // galaxy starlight: stardust scattered around the sphere, densest near it, with a few sparkling stars
    const COLS = ["55,138,221", "55,138,221", "124,108,230", "150,170,220", "232,165,40", "240,190,70", "232,165,40", "240,190,70", "216,90,48"];
    const dust = Array.from({ length: 560 }, () => ({
      a: rnd() * Math.PI * 2, r: 0.35 + 1.5 * Math.pow(rnd(), 0.9), s: 0.6 + Math.pow(rnd(), 3) * 1.8,
      o: 0.25 + rnd() * 0.55, col: COLS[Math.floor(rnd() * COLS.length)], tw: rnd() * 6.28, sp: 0.5 + rnd() * 2,
    }));
    const sparks = Array.from({ length: 11 }, () => ({ a: rnd() * Math.PI * 2, r: 1.05 + rnd() * 0.65, tw: rnd() * 6.28, sp: 0.4 + rnd() * 0.8,
      col: ((v) => (v < 0.5 ? "230,160,30" : v < 0.85 ? "55,138,221" : "124,108,230"))(rnd()) }));
    const nebulae = [   // kept inside the canvas so no glow is cut off at its edges
      { x: -0.55, y: -0.2, r: 0.9, col: "55,138,221", o: 0.12 },
      { x: 0.6, y: 0.25, r: 0.85, col: "124,108,230", o: 0.10 },
      { x: 0.1, y: -0.45, r: 0.65, col: "120,180,240", o: 0.09 },
      { x: -0.3, y: 0.45, r: 0.65, col: "216,120,150", o: 0.05 },
    ];
    const labelled = [9, 36, 54, 72, 99];
    const pulses = Array.from({ length: 7 }, () => ({ e: Math.floor(rnd() * edges.length), t: rnd() }));
    let ay = 0, ax = -0.35, clock = 0, drag: { x: number; y: number } | null = null, raf = 0, last = performance.now();
    const down = (e: PointerEvent) => { drag = { x: e.clientX, y: e.clientY }; cv.setPointerCapture(e.pointerId); };
    const move = (e: PointerEvent) => {
      if (!drag) return;
      ay += (e.clientX - drag.x) * 0.008; ax = Math.max(-1.2, Math.min(1.2, ax + (e.clientY - drag.y) * 0.008));
      drag = { x: e.clientX, y: e.clientY };
    };
    const up = () => { drag = null; };
    cv.addEventListener("pointerdown", down); cv.addEventListener("pointermove", move); cv.addEventListener("pointerup", up);

    const draw = (now: number) => {
      const dt = Math.min(64, now - last); last = now;
      if (!still) { clock += dt; if (!drag) ay += dt * 0.00012; }
      const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
      if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
      const Rv = Math.min(W / 2 / 1.5, H * 0.42), R = Rv / 0.74, cx = W / 2, cy = H / 2;   // Rv: visible sphere radius
      const cyA = Math.cos(ay), syA = Math.sin(ay), cxA = Math.cos(ax), sxA = Math.sin(ax);

      // nebula glow
      nebulae.forEach((n) => {
        const nx = cx + n.x * Rv, ny = cy + n.y * Rv, g = ctx.createRadialGradient(nx, ny, 0, nx, ny, n.r * Rv);
        g.addColorStop(0, `rgba(${n.col},${n.o})`); g.addColorStop(1, `rgba(${n.col},0)`);
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(nx, ny, n.r * Rv, 0, Math.PI * 2); ctx.fill();
      });
      const halo = ctx.createRadialGradient(cx, cy, 0, cx, cy, Rv * 1.3);
      halo.addColorStop(0, "rgba(255,255,255,0.55)"); halo.addColorStop(0.5, "rgba(170,200,245,0.16)"); halo.addColorStop(1, "rgba(55,138,221,0)");
      ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(cx, cy, Rv * 1.3, 0, Math.PI * 2); ctx.fill();
      // stardust, slowly drifting around the centre
      const drift = clock * 0.000012;
      dust.forEach((d) => {
        const x = cx + Math.cos(d.a + drift) * d.r * Rv * 1.15, y = cy + Math.sin(d.a + drift) * d.r * Rv * 0.95;
        const tw = 0.55 + 0.45 * Math.sin(d.tw + clock * 0.0012 * d.sp), inside = d.r < 1;
        ctx.fillStyle = `rgba(${d.col},${d.o * tw * (inside ? 0.45 : 1)})`; ctx.beginPath(); ctx.arc(x, y, d.s, 0, Math.PI * 2); ctx.fill();
      });
      // sparkling stars drawn as the four-point sparkle of the logo mark
      sparks.forEach((k) => {
        const x = cx + Math.cos(k.a - drift) * k.r * Rv * 1.15, y = cy + Math.sin(k.a - drift) * k.r * Rv * 0.95;
        const f = Math.pow(0.5 + 0.5 * Math.sin(k.tw + clock * 0.0015 * k.sp), 2), L = 5 + 6 * f, c = L * 0.16;
        const g = ctx.createRadialGradient(x, y, 0, x, y, L * 1.6);
        g.addColorStop(0, `rgba(${k.col},${0.35 * f + 0.08})`); g.addColorStop(1, `rgba(${k.col},0)`);
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, L * 1.6, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = `rgba(${k.col},${0.55 * f + 0.3})`;
        ctx.beginPath(); ctx.moveTo(x, y - L);
        ctx.quadraticCurveTo(x + c, y - c, x + L, y); ctx.quadraticCurveTo(x + c, y + c, x, y + L);
        ctx.quadraticCurveTo(x - c, y + c, x - L, y); ctx.quadraticCurveTo(x - c, y - c, x, y - L); ctx.fill();
        ctx.fillStyle = `rgba(255,255,255,${0.5 + 0.5 * f})`; ctx.beginPath(); ctx.arc(x, y, 1, 0, Math.PI * 2); ctx.fill();
      });

      const P = pts.map((p) => {
        const x1 = p.x * cyA + p.z * syA, z1 = -p.x * syA + p.z * cyA;
        const y2 = p.y * cxA - z1 * sxA, z2 = p.y * sxA + z1 * cxA, s = 1 / (1.9 - z2 * 0.5);
        return { X: cx + x1 * R * s * 1.4, Y: cy + y2 * R * s * 1.4, z: z2, kind: p.kind };
      });
      // rim light on the upper-left edge
      const rim = ctx.createLinearGradient(cx - Rv, cy - Rv, cx + Rv, cy + Rv);
      rim.addColorStop(0, "rgba(55,138,221,0.35)"); rim.addColorStop(0.5, "rgba(55,138,221,0)");
      ctx.strokeStyle = rim; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(cx, cy, Rv * 1.01, 0, Math.PI * 2); ctx.stroke();

      edges.forEach(([a, b]) => {
        const d = (P[a].z + P[b].z) / 2;
        ctx.strokeStyle = `rgba(80,100,130,${0.06 + 0.22 * (d + 1) / 2})`; ctx.lineWidth = 0.7;
        ctx.beginPath(); ctx.moveTo(P[a].X, P[a].Y); ctx.lineTo(P[b].X, P[b].Y); ctx.stroke();
      });
      pulses.forEach((u) => {
        u.t += still ? 0 : dt * 0.0006;
        if (u.t > 1) { u.t = 0; u.e = Math.floor(rnd() * edges.length); }
        const [a, b] = edges[u.e];
        if ((P[a].z + P[b].z) / 2 < -0.2) return;
        const px = (k: number) => P[a].X + (P[b].X - P[a].X) * k, py = (k: number) => P[a].Y + (P[b].Y - P[a].Y) * k;
        const t0 = Math.max(0, u.t - 0.35);
        const g = ctx.createLinearGradient(px(t0), py(t0), px(u.t), py(u.t));
        g.addColorStop(0, "rgba(55,138,221,0)"); g.addColorStop(1, "rgba(55,138,221,0.85)");
        ctx.strokeStyle = g; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(px(t0), py(t0)); ctx.lineTo(px(u.t), py(u.t)); ctx.stroke();
        const glow = ctx.createRadialGradient(px(u.t), py(u.t), 0, px(u.t), py(u.t), 7);
        glow.addColorStop(0, "rgba(55,138,221,0.55)"); glow.addColorStop(1, "rgba(55,138,221,0)");
        ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(px(u.t), py(u.t), 7, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(px(u.t), py(u.t), 1.3, 0, Math.PI * 2); ctx.fill();
      });
      [...P.keys()].sort((i, j) => P[i].z - P[j].z).forEach((i) => {
        const p = P[i], f = (p.z + 1) / 2, r = p.kind ? 2.4 + 2.2 * f : 1.2 + 1.4 * f;
        const col = p.kind === 1 ? "55,138,221" : p.kind === 2 ? "216,90,48" : "110,120,135";
        if (p.kind && p.z > 0) {
          const pulse = 0.8 + 0.2 * Math.sin(clock * 0.003 + i);
          const g = ctx.createRadialGradient(p.X, p.Y, 0, p.X, p.Y, r * 4.5);
          g.addColorStop(0, `rgba(${col},${0.38 * f * pulse})`); g.addColorStop(1, `rgba(${col},0)`);
          ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.X, p.Y, r * 4.5, 0, Math.PI * 2); ctx.fill();
        }
        ctx.fillStyle = `rgba(${col},${0.25 + 0.7 * f})`; ctx.beginPath(); ctx.arc(p.X, p.Y, r, 0, Math.PI * 2); ctx.fill();
      });

      ctx.font = "12px system-ui, sans-serif"; ctx.textBaseline = "middle";
      labelled.forEach((i, k) => {
        const p = P[i], a = Math.max(0, Math.min(1, (p.z - 0.05) * 3));
        if (!a) return;
        const text = labelsRef.current[k] || "", w = ctx.measureText(text).width + 16;
        const lx = Math.min(p.X + 14, W - w - 4), ly = p.Y - 14;
        ctx.globalAlpha = a;
        ctx.strokeStyle = "rgba(55,138,221,0.6)"; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(p.X, p.Y); ctx.lineTo(lx, ly); ctx.stroke();
        ctx.fillStyle = "rgba(255,255,255,0.95)"; ctx.strokeStyle = "rgba(0,0,0,0.15)";
        ctx.beginPath(); ctx.roundRect(lx, ly - 11, w, 22, 11); ctx.fill(); ctx.stroke();
        ctx.fillStyle = "#2c2c2a"; ctx.fillText(text, lx + 8, ly);
        ctx.globalAlpha = 1;
      });
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(raf); cv.removeEventListener("pointerdown", down); cv.removeEventListener("pointermove", move); cv.removeEventListener("pointerup", up); };
  }, []);
  return <canvas ref={ref} className="sphere" aria-hidden="true" />;
}
