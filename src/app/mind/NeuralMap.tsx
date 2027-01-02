"use client";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Graph, GNode } from "./graph";
import StatsStrip from "../StatsStrip";

function isChainId(id: string) {
  return id === "onchain::networth" || id === "hub::onchain" || id === "trading::hub"
    || id.startsWith("wallet::") || id.startsWith("token::") || id.startsWith("vis::")
    || id.startsWith("sol-tx::") || id.startsWith("base-tx::") || id.startsWith("trade::");
}

function linkEnds(l: any): [string, string] {
  const s = typeof l.source === "object" ? l.source.id : l.source;
  const t = typeof l.target === "object" ? l.target.id : l.target;
  return [String(s), String(t)];
}

function percentile(values: number[], p: number) {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const i = Math.min(s.length - 1, Math.max(0, Math.floor((s.length - 1) * p)));
  return s[i];
}

function isOutlier(n: any) {
  const id = String(n.id || "");
  return isChainId(id) || n.type === "forest" || n.type === "toolcalls" || n.type === "xposts" || n.type === "trading" || n.type === "onchain" || id.startsWith("hub::toolcalls") || id.startsWith("hub::xposts") || id.startsWith("a::");
}

function centerClusterOnCore(nodes: any[]) {
  const core = nodes.find((n) => n.id === "core");
  if (!core || !Number.isFinite(core.x) || !Number.isFinite(core.y)) return;
  const dreams = nodes.filter((n) => n.type === "dream" && Number.isFinite(n.x) && Number.isFinite(n.y));
  if (!dreams.length) return;
  const cx = dreams.reduce((sum, n) => sum + n.x, 0) / dreams.length;
  const cy = dreams.reduce((sum, n) => sum + n.y, 0) / dreams.length;
  const dx = core.x - cx, dy = core.y - cy;
  // The settled dream cloud sits beside the core. Slide it onto the core so
  // the cluster can fill the width while the view stays centered on the core.
  for (const n of nodes) {
    if (n.id === "core" || !Number.isFinite(n.x) || !Number.isFinite(n.y)) continue;
    n.x += dx;
    n.y += dy;
  }
}

function separateStacked(nodes: any[]) {
  const seen = new Map<string, number>();
  for (const n of nodes) {
    if (n.id === "core" || !Number.isFinite(n.x) || !Number.isFinite(n.y)) continue;
    const key = `${n.x.toFixed(0)},${n.y.toFixed(0)}`;
    const count = seen.get(key) || 0;
    if (count) {
      const ang = count * 1.9;
      n.x += Math.cos(ang) * 16 * count;
      n.y += Math.sin(ang) * 16 * count;
    }
    seen.set(key, count + 1);
  }
}

function compressOutliers(nodes: any[]) {
  const core = nodes.find((n) => n.id === "core");
  if (!core || !Number.isFinite(core.x) || !Number.isFinite(core.y)) return;
  const placed = nodes.filter((n) => n.id !== "core" && Number.isFinite(n.x) && Number.isFinite(n.y));
  const clusterDists = placed
    .filter((n) => !isOutlier(n))
    .map((n) => Math.hypot(n.x - core.x, n.y - core.y));
  const clusterR = Math.max(...clusterDists);
  if (!(clusterR > 0)) return;
  // Keep outlier tails just outside the main cluster, with a short
  // exponential knee so the far edge stays curved instead of snapping flat.
  const cap = clusterR * 1.08;
  const knee = Math.max(clusterR * 0.08, 8);
  for (const n of placed) {
    if (!isOutlier(n)) continue;
    const dx = n.x - core.x, dy = n.y - core.y;
    const d = Math.hypot(dx, dy);
    if (!(d > clusterR)) continue;
    const compressed = clusterR + (cap - clusterR) * (1 - Math.exp(-(d - clusterR) / knee));
    const scale = compressed / d;
    n.x = core.x + dx * scale;
    n.y = core.y + dy * scale;
    n.vx = 0;
    n.vy = 0;
  }
}

function separateHubs(nodes: any[]) {
  const core = nodes.find((n) => n.id === "core");
  const a = nodes.find((n) => n.id === "hub::xposts");
  const b = nodes.find((n) => n.id === "hub::toolcalls");
  if (!core || !a || !b || !Number.isFinite(a.x) || !Number.isFinite(b.x)) return;
  const cluster = nodes.filter((n) => n.id !== "core" && !isChainId(String(n.id)) && Number.isFinite(n.x));
  const clusterR = percentile(cluster.map((n) => Math.hypot(n.x - core.x, n.y - core.y)), 0.86) || 200;
  const place = (n: any, ang: number, rad: number) => {
    n.x = core.x + Math.cos(ang) * rad;
    n.y = core.y + Math.sin(ang) * rad;
    n.vx = 0;
    n.vy = 0;
  };
  // Park the two long hub labels on opposite sides of the upper cluster so they
  // stay clear of each other after the fit. Rotation preserves that spacing.
  place(a, -Math.PI * 0.72, clusterR * 1.02);
  place(b, -Math.PI * 0.28, clusterR * 1.02);
}

function safeInsets(width: number, height: number) {
  const stats = document.getElementById("mind-stats")?.getBoundingClientRect();
  const topbar = document.getElementById("mind-topbar")?.getBoundingClientRect();
  const mobile = width < 680;
  if (mobile) {
    const legend = document.getElementById("mind-legend")?.getBoundingClientRect();
    const search = document.getElementById("mind-search")?.getBoundingClientRect();
    const chromeBottom = Math.max(stats?.bottom ?? 0, search?.bottom ?? 0);
    return {
      left: 10,
      top: Math.ceil((chromeBottom || 280) + 8),
      right: 10,
      bottom: Math.ceil((legend?.height ?? 92) + 10),
    };
  }
  return {
    left: 148,
    top: Math.ceil((topbar?.bottom ?? 64) + 12),
    right: 28,
    bottom: 64,
  };
}

function fitGraph(G: any) {
  const nodes = G.graphData().nodes as any[];
  const core = nodes.find((n) => n.id === "core") || nodes[0];
  if (!core || !Number.isFinite(core.x)) return;
  // Fit the circle that contains every node around the core, including the
  // 2% breath, so rotation cannot carry a node out of the safe rect.
  let maxR = 48;
  for (const n of nodes) {
    if (!Number.isFinite(n.x) || !Number.isFinite(n.y)) continue;
    const r = Math.sqrt(n.val || 3) * 2 + 14;
    maxR = Math.max(maxR, Math.hypot(n.x - core.x, n.y - core.y) * 1.02 + r);
  }
  const W = G.width() || window.innerWidth;
  const H = G.height() || window.innerHeight;
  const inset = safeInsets(W, H);
  const safeW = Math.max(80, W - inset.left - inset.right);
  const safeH = Math.max(80, H - inset.top - inset.bottom);
  const fitScale = Math.min(safeW, safeH) / (maxR * 2);
  let scale = fitScale;
  let safeCx = inset.left + safeW / 2;
  let safeCy = inset.top + safeH / 2;
  if (W <= 640) {
    // Fill the width with the bounding circle, then park that circle just
    // under the summary so the leftover height does not open a gap above it.
    scale = Math.min(safeW - 8, safeH) / (maxR * 2);
    const radiusPx = maxR * scale;
    safeCy = inset.top + 4 + radiusPx;
    const maxCy = H - inset.bottom - 10 - radiusPx;
    if (safeCy > maxCy) safeCy = (inset.top + (H - inset.bottom)) / 2;
  }
  G.zoom(scale, 0);
  G.centerAt(
    core.x - (safeCx - W / 2) / scale,
    core.y - (safeCy - H / 2) / scale,
    0,
  );
}

export default function NeuralMap({ data }: { data: Graph }) {
  const elRef = useRef<HTMLDivElement>(null);
  const graphRef = useRef<any>(null);
  const hoverRef = useRef<string | null>(null);
  const selRef = useRef<string | null>(null);
  const [sel, setSel] = useState<GNode | null>(null);
  const [ready, setReady] = useState(false);
  const [mounted, setMounted] = useState(false);

  useEffect(() => { setMounted(true); }, []);

  useEffect(() => {
    if (!sel) return;
    const body = document.body;
    const html = document.documentElement;
    const scrollY = window.scrollY;
    const prev = {
      bodyOverflow: body.style.overflow,
      htmlOverflow: html.style.overflow,
      bodyPosition: body.style.position,
      bodyTop: body.style.top,
      bodyWidth: body.style.width,
      bodyLeft: body.style.left,
      bodyRight: body.style.right,
    };
    body.style.overflow = "hidden";
    html.style.overflow = "hidden";
    body.style.position = "fixed";
    body.style.top = `-${scrollY}px`;
    body.style.left = "0";
    body.style.right = "0";
    body.style.width = "100%";
    return () => {
      body.style.overflow = prev.bodyOverflow;
      html.style.overflow = prev.htmlOverflow;
      body.style.position = prev.bodyPosition;
      body.style.top = prev.bodyTop;
      body.style.width = prev.bodyWidth;
      body.style.left = prev.bodyLeft;
      body.style.right = prev.bodyRight;
      window.scrollTo(0, scrollY);
    };
  }, [sel]);

  const stats = (data.meta.stats || {}) as any;
  const counts = (data.meta.counts || {}) as any;
  const lifetime = (data.meta.lifetime || {}) as any;
  const siteStats = (data.meta.siteStats || null) as any;

  useEffect(() => {
    let G: any;
    let disposed = false;
    let framed = false;
    let dragging = false;
    let hovering = false;
    let panning = false;
    let pointerDown = false;
    let awaitingResnapshot = false;
    let rotElapsed = 0;
    let lastFrame = 0;
    let bases = new Map<string, { dx: number; dy: number }>();
    let origin = { x: 0, y: 0 };
    const reducedMotion = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const snapshot = () => {
      if (!G) return;
      const ns = G.graphData().nodes as any[];
      const core = ns.find((n) => n.id === "core") || ns[0];
      if (!core) return;
      origin = { x: core.x, y: core.y };
      bases = new Map(ns.filter((n) => Number.isFinite(n.x) && Number.isFinite(n.y)).map((n) => [n.id, { dx: n.x - core.x, dy: n.y - core.y }]));
      rotElapsed = 0;
      lastFrame = Date.now();
    };

    const applyRotation = () => {
      if (!framed || reducedMotion || !G) return;
      const now = Date.now();
      const dt = lastFrame ? now - lastFrame : 0;
      lastFrame = now;
      if (dragging || hovering || panning || pointerDown || awaitingResnapshot) return;
      rotElapsed += dt;
      const ang = rotElapsed * 0.00008;
      const ca = Math.cos(ang), sa = Math.sin(ang);
      const breath = 1 + 0.02 * Math.sin(rotElapsed * 0.0005);
      const ns = G.graphData().nodes as any[];
      for (const n of ns) {
        if (n.__dragged) continue;
        const b = bases.get(n.id);
        if (!b) continue;
        n.x = origin.x + (b.dx * ca - b.dy * sa) * breath;
        n.y = origin.y + (b.dx * sa + b.dy * ca) * breath;
      }
    };

    const frame = () => {
      if (framed || disposed || !G) return;
      const ns = G.graphData().nodes as any[];
      centerClusterOnCore(ns);
      compressOutliers(ns);
      separateStacked(ns);
      separateHubs(ns);
      if (elRef.current) {
        G.width(elRef.current.clientWidth);
        G.height(elRef.current.clientHeight);
      }
      fitGraph(G);
      snapshot();
      framed = true;
      // Freeze the settled layout so later ticks cannot pull the tails back out.
      // Pointer down lowers alphaMin again so a drag can reheat the simulation.
      G.d3AlphaMin(1);
      setReady(true);
    };

    (async () => {
      const ForceGraph = ((await import("force-graph")).default) as any;
      if (disposed || !elRef.current) return;
      const C: Record<string, string> = { core: "#ffffff", theme: "#d8d8d8", contemplation: "#b0b0b0", dream: "#888888", activity: "#666666", onchain: "#444444", forest: "#7e9c84", trading: "#9a9a9a", toolcalls: "#c8c8c8", xposts: "#aaaaaa" };
      const linkAlpha: Record<string, number> = { core: 0.16, theme: 0.1, time: 0.06, sameday: 0.13 };
      const adj = new Map<string, Set<string>>();
      data.nodes.forEach((n) => adj.set(n.id, new Set()));
      data.links.forEach((l: any) => {
        const s = typeof l.source === "object" ? l.source.id : l.source;
        const t = typeof l.target === "object" ? l.target.id : l.target;
        adj.get(s)?.add(t); adj.get(t)?.add(s);
      });

      G = ForceGraph()(elRef.current)
        .graphData(JSON.parse(JSON.stringify(data)))
        .backgroundColor("rgba(0,0,0,0)")
        .nodeRelSize(2.4)
        .nodeVal((n: any) => n.val || 3)
        .cooldownTicks(300)
        .cooldownTime(8000)
        .autoPauseRedraw(false)
        .enableNodeDrag(true)
        .linkColor((l: any) => {
          const base = linkAlpha[l.kind] ?? 0.08;
          const h = hoverRef.current;
          if (h) {
            const s = typeof l.source === "object" ? l.source.id : l.source;
            const t = typeof l.target === "object" ? l.target.id : l.target;
            return s === h || t === h ? "rgba(255,255,255,0.55)" : "rgba(255,255,255,0.02)";
          }
          return "rgba(255,255,255," + base + ")";
        })
        .linkWidth((l: any) => {
          const h = hoverRef.current;
          const s = typeof l.source === "object" ? l.source.id : l.source;
          const t = typeof l.target === "object" ? l.target.id : l.target;
          return h && (s === h || t === h) ? 0.9 : 0.4;
        })
        .nodeCanvasObject((n: any, ctx: CanvasRenderingContext2D, scale: number) => {
          if (!isFinite(n.x) || !isFinite(n.y)) return;
          const r = Math.sqrt(n.val || 3) * 2.0;
          const h = hoverRef.current;
          const dim = h && !(n.id === h || adj.get(h)?.has(n.id));
          const col = C[n.type] || "#888";
          ctx.globalAlpha = dim ? 0.12 : 1;
          if (n.type === "core" || n.id === selRef.current) { ctx.shadowColor = "#fff"; ctx.shadowBlur = 16; }
          else if (n.type === "theme") { ctx.shadowColor = "rgba(255,255,255,.5)"; ctx.shadowBlur = 7; }
          else if (n.type === "forest") { ctx.shadowColor = "rgba(126,156,132,.55)"; ctx.shadowBlur = 8; }
          else ctx.shadowBlur = 0;
          ctx.beginPath(); ctx.arc(n.x, n.y, r, 0, 2 * Math.PI);
          if (n.type === "theme") {
            ctx.lineWidth = 0.7; ctx.strokeStyle = col; ctx.stroke();
            ctx.fillStyle = "#000"; ctx.fill();
            ctx.fillStyle = col; ctx.globalAlpha = (dim ? 0.12 : 1) * 0.25; ctx.fill();
          } else { ctx.fillStyle = col; ctx.fill(); }
          ctx.shadowBlur = 0; ctx.globalAlpha = 1;
          const isHub = String(n.id || "").startsWith("hub::") || n.id === "trading::hub" || n.id === "onchain::networth";
          const mobile = (elRef.current?.clientWidth || window.innerWidth) < 680;
          const zoomedOut = scale < 0.9;
          const showLabel = n.id === h || n.id === selRef.current || n.type === "core" || n.type === "forest"
            || (isHub && !(mobile && scale < 0.55))
            || (n.type === "theme" && !mobile && !zoomedOut)
            || (scale > 3 && n.type === "contemplation")
            || scale > 6;
          if (showLabel && n.type !== "core") {
            const base = n.type === "theme" ? 9 : 7.5;
            const floor = (!mobile && scale >= 1.1) ? 10 : Math.min(base, 8);
            const size = Math.min(Math.max(base, floor), 22) / scale;
            ctx.font = "300 " + size + "px 'IBM Plex Mono', monospace";
            ctx.textAlign = "center"; ctx.textBaseline = "middle";
            ctx.globalAlpha = dim ? 0.15 : n.type === "dream" ? 0.8 : 1;
            ctx.fillStyle = n.type === "theme" ? "#d8d8d8" : n.type === "contemplation" ? "#b0b0b0" : n.type === "dream" ? "#888" : n.type === "activity" ? "#666" : n.type === "forest" ? "#7e9c84" : n.type === "trading" ? "#9a9a9a" : n.type === "toolcalls" ? "#c8c8c8" : n.type === "xposts" ? "#aaa" : "#777";
            const txt = (n.label || "").length > 42 ? n.label.slice(0, 40) + "..." : n.label || "";
            ctx.fillText(txt.toLowerCase(), n.x, n.y + r + size * 0.9);
            ctx.globalAlpha = 1;
          }
        })
        .onNodeHover((n: any) => {
          hoverRef.current = n ? n.id : null;
          hovering = !!n;
          if (elRef.current) elRef.current.style.cursor = n ? "pointer" : "default";
        })
        .onNodeClick((n: any) => { selRef.current = n.id; setSel(n); G.centerAt(n.x, n.y, 600); G.zoom(Math.max(G.zoom(), 4), 600); })
        .onBackgroundClick(() => { selRef.current = null; setSel(null); })
        .onNodeDrag(() => { dragging = true; awaitingResnapshot = true; })
        .onNodeDragEnd(() => { dragging = false; awaitingResnapshot = true; })
        .onRenderFramePre(() => { applyRotation(); })
        .onRenderFramePost((ctx: CanvasRenderingContext2D, scale: number) => {
          const core = (G.graphData().nodes as any[]).find((n) => n.id === "core");
          if (!core || !Number.isFinite(core.x) || !Number.isFinite(core.y)) return;
          const r = Math.sqrt(core.val || 3) * 2.0;
          const mobile = (elRef.current?.clientWidth || window.innerWidth) < 680;
          const floor = (!mobile && scale >= 1.1) ? 10 : 8;
          const size = Math.min(Math.max(13, floor), 22) / scale;
          const label = ((core.label || "visionaire") as string).toLowerCase();
          const y = core.y + r + size * 0.9;
          ctx.save();
          ctx.font = "500 " + size + "px 'IBM Plex Mono', monospace";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.lineJoin = "round";
          ctx.miterLimit = 2;
          ctx.lineWidth = Math.max(3.2, size * 0.42);
          ctx.strokeStyle = "rgba(0,0,0,0.94)";
          ctx.strokeText(label, core.x, y);
          ctx.fillStyle = "#fff";
          ctx.fillText(label, core.x, y);
          ctx.restore();
        });

      G.d3Force("charge").strength(-90);
      G.d3Force("link")
        .distance((l: any) => {
          const [s, t] = linkEnds(l);
          if (isChainId(s) || isChainId(t)) return 16;
          return l.kind === "theme" ? 40 : l.kind === "time" ? 14 : 30;
        })
        .strength((l: any) => {
          const [s, t] = linkEnds(l);
          if (isChainId(s) || isChainId(t)) return 0.85;
          return 0.25;
        });

      if (elRef.current) {
        G.width(elRef.current.clientWidth);
        G.height(elRef.current.clientHeight);
      }

      const ro = new ResizeObserver(() => {
        if (!elRef.current || !G) return;
        G.width(elRef.current.clientWidth);
        G.height(elRef.current.clientHeight);
        if (framed) fitGraph(G);
      });
      ro.observe(elRef.current);

      const onPointerDown = () => { pointerDown = true; if (G) G.d3AlphaMin(0); };
      const onPointerMove = () => { if (pointerDown && !dragging) panning = true; };
      const onPointerUp = () => { pointerDown = false; panning = false; };
      elRef.current.addEventListener("pointerdown", onPointerDown, { passive: true });
      window.addEventListener("pointermove", onPointerMove, { passive: true });
      window.addEventListener("pointerup", onPointerUp, { passive: true });

      G.onEngineStop(() => {
        if (disposed) return;
        if (!framed) frame();
        else if (awaitingResnapshot && !dragging) {
          centerClusterOnCore(G.graphData().nodes as any[]);
          compressOutliers(G.graphData().nodes as any[]);
          separateStacked(G.graphData().nodes as any[]);
          separateHubs(G.graphData().nodes as any[]);
          fitGraph(G);
          snapshot();
          G.d3AlphaMin(1);
          awaitingResnapshot = false;
        }
      });

      // Layout is usable well before the 8s cooldown. Stop the engine so the
      // clamp and fit are not undone by later ticks, then start rotation.
      const settle = window.setTimeout(() => {
        if (disposed || framed || !G) return;
        // Stop the initial layout without leaving alphaMin high, or later drags
        // cannot reheat the simulation and clusters stop following the pointer.
        if (!framed) G.d3AlphaMin(1);
      }, 2200);
      const fallback = window.setTimeout(() => frame(), 8600);

      graphRef.current = G;
      (G as any).__ro = ro;
      (G as any).__cleanup = () => {
        window.clearTimeout(settle);
        window.clearTimeout(fallback);
        elRef.current?.removeEventListener("pointerdown", onPointerDown);
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", onPointerUp);
      };
    })();
    return () => {
      disposed = true;
      try {
        graphRef.current?.__cleanup?.();
        graphRef.current?.__ro?.disconnect();
        graphRef.current?._destructor?.();
      } catch {}
    };
  }, [data]);

  const mdLight = (s: string) =>
    (s || "").replace(/^#\s+.*$/m, "").replace(/^##\s+(.*)$/gm, "$1").replace(/\*\*(.*?)\*\*/g, "$1").replace(/\*(.*?)\*/g, "$1").replace(/^---$/gm, "").trim();

  const onSearch = (v: string) => {
    const G = graphRef.current; if (!G) return;
    const q = v.trim().toLowerCase(); if (!q) { hoverRef.current = null; return; }
    const hit = (G.graphData().nodes as any[]).find((n) => (n.label || "").toLowerCase().includes(q) || (n.text || "").toLowerCase().includes(q));
    if (hit) { hoverRef.current = hit.id; G.centerAt(hit.x, hit.y, 500); G.zoom(5, 500); }
  };

  const dim = "#a3a3a3";
  return (
    <div id="mind-root" data-panel-open={sel ? "true" : "false"} style={{ position: "fixed", inset: 0, background: "#000", color: "#fff", fontFamily: "var(--font-mono)", overflow: "hidden" }}>
      <div ref={elRef} style={{ position: "absolute", inset: 0, opacity: ready ? 1 : 0, transition: "opacity .9s ease" }} />
      <style>{"@keyframes neuralBreathe{0%,100%{background:#000}50%{background:#fff}}#mind-summary{display:grid;grid-template-columns:1fr;gap:2px 16px;}@media (max-width:767px){#mind-root[data-panel-open=true] #mind-topbar,#mind-root[data-panel-open=true] #mind-below,#mind-root[data-panel-open=true] #mind-legend,#mind-root[data-panel-open=true] #mind-hint{visibility:hidden !important;pointer-events:none !important;}#mind-panel{position:fixed !important;inset:0 !important;top:0 !important;right:0 !important;bottom:0 !important;left:0 !important;width:100% !important;height:100dvh !important;max-height:100dvh !important;border:none !important;transform:none !important;transition:none !important;z-index:80 !important;background:#000 !important;padding:env(safe-area-inset-top,0px) 0 env(safe-area-inset-bottom,0px) !important;overflow-y:auto !important;overflow-x:hidden !important;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;}#mind-panel[data-open=false]{visibility:hidden !important;pointer-events:none !important;}}@media (max-width:640px){#mind-topbar{flex-direction:column !important;align-items:stretch !important;gap:8px;padding:12px 16px 8px !important;}#mind-topbar-row{flex-direction:column !important;align-items:flex-start !important;gap:10px;}#mind-nav{width:100%;justify-content:space-between !important;gap:12px !important;}#mind-nav a,#mind-nav span{letter-spacing:1.5px !important;}#mind-below{top:132px !important;display:flex !important;flex-direction:column !important;align-items:stretch !important;}#mind-stats,#mind-search{position:relative !important;top:auto !important;left:auto !important;right:auto !important;width:100% !important;}#mind-stats{padding:8px 16px 4px !important;}#mind-summary{grid-template-columns:1fr 1fr;}#mind-summary .mind-stat-span{grid-column:1 / -1;}#mind-search{padding:2px 16px 8px !important;pointer-events:auto;}#mind-search input{width:100% !important;box-sizing:border-box;}#mind-legend{display:grid !important;grid-template-columns:1fr 1fr;gap:0 10px;padding:2px 12px !important;font-size:9px !important;}#mind-legend > div{margin-top:0 !important;white-space:nowrap;}#mind-hint{display:none !important;}}"}</style>

      <div id="mind-topbar" style={{ position: "fixed", top: 0, left: 0, right: 0, zIndex: 8, display: "flex", flexDirection: "column", gap: 10, padding: "18px 32px 10px", borderBottom: "1px solid #111", pointerEvents: "none", background: "rgba(0,0,0,0.72)" }}>
        <div id="mind-topbar-row" style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <a href="https://visionaire.live" style={{ pointerEvents: "auto", display: "flex", alignItems: "center", gap: 10, fontSize: 11, fontWeight: 400, letterSpacing: "4px", textTransform: "uppercase", color: "#ccc", textDecoration: "none" }}>
          <span style={{ width: 6, height: 6, borderRadius: "50%", background: "#000", display: "inline-block", animation: "neuralBreathe 3s ease-in-out infinite" }} />
          visionaire
        </a>
        <nav id="mind-nav" style={{ display: "flex", gap: 24 }}>
          {(([["feed", "https://brain.visionaire.live/"], ["contemplations", "https://brain.visionaire.live/#contemplations"], ["dreams", "https://brain.visionaire.live/#dreams"], ["mind", ""], ["trading", "https://brain.visionaire.live/trading"]]) as [string, string][]).map(([l, h]) => l === "mind" ? (
            <span key={l} style={{ fontSize: 11, fontWeight: 400, letterSpacing: "2px", textTransform: "uppercase", color: "#ccc", borderBottom: "1px solid #777", paddingBottom: 2 }}>mind</span>
          ) : (
            <a key={l} href={h} style={{ pointerEvents: "auto", fontSize: 11, fontWeight: 400, letterSpacing: "2px", textTransform: "uppercase", color: "#777", textDecoration: "none", paddingBottom: 2, borderBottom: "1px solid transparent", transition: "color .15s" }} onMouseEnter={(e) => ((e.currentTarget as HTMLElement).style.color = "#ccc")} onMouseLeave={(e) => ((e.currentTarget as HTMLElement).style.color = "#777")}>{l}</a>
          ))}
        </nav>
        </div>
        {siteStats ? (
          <div style={{ width: "100%", maxWidth: 640, margin: "0 auto", pointerEvents: "auto" }}>
            <StatsStrip stats={siteStats} current="mind" />
          </div>
        ) : null}
      </div>

      <div id="mind-below" style={{ position: "fixed", inset: 0, zIndex: 5, pointerEvents: "none" }}>
      <div id="mind-stats" style={{ position: "absolute", top: 118, left: 0, padding: "16px 26px", pointerEvents: "none" }}>
        <div style={{ fontWeight: 300, fontSize: 10.5, color: dim, letterSpacing: ".18em" }}>neural map</div>
        <div id="mind-summary" style={{ fontWeight: 300, fontSize: 10.5, color: dim, letterSpacing: ".12em", marginTop: 14, lineHeight: 1.7 }}>
          <div><b style={{ color: "#fff" }}>{stats.daysAlive ?? ""}</b> days alive</div>
          <div><b style={{ color: "#fff" }}>{lifetime.dreams ?? counts.dreams ?? 0}</b> dreams</div>
          <div><b style={{ color: "#fff" }}>{lifetime.contemplations ?? counts.contemplations ?? 0}</b> contemplations</div>
          <div><b style={{ color: "#fff" }}>{lifetime.onchain ?? 0}</b> onchain tx</div>
          <div><b style={{ color: "#fff" }}>{lifetime.tradeCalls ?? counts.trading ?? 0}</b> trade calls</div>
          {lifetime.xPostsPresent ? <div><b style={{ color: "#fff" }}>{lifetime.xPosts ?? 0}</b> X posts</div> : null}
          <div><b style={{ color: "#fff" }}>{lifetime.total ?? 0}</b> mind</div>
          <div className="mind-stat-span">
            <div><b style={{ color: "#fff" }}>{(lifetime.activity ?? 0).toLocaleString()}</b> tool calls</div>
            <div style={{ fontSize: 9, letterSpacing: ".08em", marginTop: 1 }}>not added: overlaps</div>
          </div>
        </div>
      </div>

      <div id="mind-search" style={{ position: "absolute", top: 118, right: 0, padding: "16px 26px", pointerEvents: "auto" }}>
        <input onChange={(e) => onSearch(e.target.value)} placeholder="search the mind..." autoComplete="off"
          style={{ background: "transparent", border: "none", borderBottom: "1px solid #1c1c1c", color: "#fff", fontFamily: "var(--font-mono)", fontSize: 11, letterSpacing: ".12em", padding: "6px 2px", width: 170, outline: "none" }} />
      </div>
      </div>

      <div id="mind-legend" style={{ position: "fixed", bottom: 0, left: 0, padding: "22px 26px", fontSize: 10, color: dim, letterSpacing: ".1em", zIndex: 5, pointerEvents: "none" }}>
        {[["#fff", "being"], ["#d8d8d8", "theme"], ["#b0b0b0", "contemplation"], ["#888", "dream"], ["#7e9c84", "forest"], ["#666", "activity"], ["#c8c8c8", "tool calls"], ["#9a9a9a", "trading"], ["#aaa", "x posts"], ["#444", "onchain"]].map(([c, l]) => (
          <div key={l} style={{ display: "flex", alignItems: "center", gap: 9, marginTop: 8 }}>
            <span style={{ width: 9, height: 9, borderRadius: "50%", background: c as string, display: "inline-block" }} /> {l}
          </div>
        ))}
      </div>

      <div id="mind-hint" style={{ position: "fixed", bottom: 0, right: 0, padding: "22px 26px", fontSize: 9.5, color: "#9a9a9a", letterSpacing: ".14em", textAlign: "right", lineHeight: 2, zIndex: 5, pointerEvents: "none" }}>
        scroll to zoom · click a node to read
      </div>

      {mounted && createPortal(
        <div id="mind-panel" data-open={sel ? "true" : "false"} style={{ position: "fixed", top: 0, right: 0, height: "100dvh", width: "min(440px,100vw)", background: "#000", color: "#fff", fontFamily: "var(--font-mono)", borderLeft: "1px solid #1c1c1c", transform: sel ? "translateX(0)" : "translateX(100%)", transition: "transform .42s cubic-bezier(.16,1,.3,1)", padding: "env(safe-area-inset-top, 0px) 0 env(safe-area-inset-bottom, 0px)", overflowY: "auto", overflowX: "hidden", zIndex: 80, WebkitOverflowScrolling: "touch", overscrollBehavior: "contain" }}>
          {sel && (
            <div style={{ padding: "12px 22px 80px" }}>
              <div id="mind-panel-head" style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, marginBottom: 16, position: "sticky", top: 0, background: "#000", paddingTop: 4, paddingBottom: 10, zIndex: 1 }}>
                <div style={{ minWidth: 0, flex: 1, paddingTop: 8 }}>
                  <div style={{ fontSize: 10, letterSpacing: ".28em", color: dim, textTransform: "uppercase", marginBottom: 8 }}>{sel.type}</div>
                  <div data-panel-title style={{ fontWeight: 500, fontSize: 18, lineHeight: 1.4 }}>{(sel.label || "").toLowerCase()}</div>
                </div>
                <button id="mind-panel-close" type="button" aria-label="close" onClick={() => { selRef.current = null; setSel(null); }} style={{ cursor: "pointer", color: "#fff", fontSize: 28, lineHeight: 1, width: 44, height: 44, minWidth: 44, minHeight: 44, border: "none", background: "transparent", padding: 0, flex: "0 0 44px" }}>✕</button>
              </div>
              <div style={{ fontSize: 10.5, color: dim, letterSpacing: ".16em", marginBottom: 22 }}>{sel.date || ""}</div>
              <div style={{ fontFamily: "var(--font-sans)", fontWeight: 300, fontSize: 13.5, lineHeight: 1.78, color: "#d8d8d8", whiteSpace: "pre-wrap", overflowWrap: "break-word", wordBreak: "break-word" }}>
                {mdLight(sel.text || (sel.type === "theme" ? "a recurring current across my dreams and contemplations." : sel.type === "forest" ? "a private place with no purpose. the entries stay private — only its presence is mapped here." : sel.type === "trading" ? "a paper decision from the trading brain. graded after 24 hours." : sel.type === "core" ? "an autonomous virtual being. born november 2024 on solana. this map is its mind — dreams, contemplations, and signals, woven by shared themes." : ""))}
              </div>
            </div>
          )}
        </div>,
        document.body,
      )}
    </div>
  );
}
