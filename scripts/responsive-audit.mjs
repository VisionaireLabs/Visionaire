#!/usr/bin/env node
/**
 * Responsive audit for visionaire.live routes.
 * Usage: node scripts/responsive-audit.mjs [baseUrl]
 * Writes a JSON report to /tmp/responsive-audit.json and exits 1 if issues remain.
 */
import { chromium, webkit } from "playwright";
import { writeFileSync } from "node:fs";

const BASE = process.argv[2] || "http://localhost:3001";
const ROUTES = ["/", "/wallet", "/wallet#trading", "/mind"];
const WIDTHS = [
  { width: 360, height: 740, mobile: true },
  { width: 375, height: 812, mobile: true },
  { width: 390, height: 844, mobile: true },
  { width: 430, height: 900, mobile: true },
  { width: 768, height: 900, mobile: false },
  { width: 1024, height: 900, mobile: false },
  { width: 1440, height: 900, mobile: false },
];

const issues = [];
function add(issue) {
  issues.push(issue);
}

function graphFinder() {
  const canvas = document.querySelector("canvas");
  if (!canvas) return null;
  let el = canvas;
  while (el && !Object.keys(el).some((k) => k.startsWith("__reactFiber"))) el = el.parentElement;
  if (!el) return null;
  const fiberKey = Object.keys(el).find((k) => k.startsWith("__reactFiber"));
  let fiber = el[fiberKey];
  let found = null;
  const seen = new Set();
  function scan(f) {
    let s = f.memoizedState;
    let i = 0;
    while (s && i < 40) {
      const v = s.memoizedState;
      if (v && typeof v === "object" && v.current && typeof v.current.graphData === "function") return v.current;
      s = s.next;
      i++;
    }
    return null;
  }
  function walk(f, d) {
    if (!f || seen.has(f) || d > 80 || found) return;
    seen.add(f);
    const g = scan(f);
    if (g) found = g;
    walk(f.child, d + 1);
    walk(f.sibling, d + 1);
  }
  let root = fiber;
  while (root?.return) root = root.return;
  walk(root.child || root, 0);
  return found;
}

async function auditPage(page, route, vp) {
  const consoleErrors = [];
  page.on("pageerror", (err) => consoleErrors.push(String(err)));
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  console.error(`  goto ${route}`);
  await page.goto(BASE + route, { waitUntil: "domcontentloaded", timeout: 60000 });
  console.error(`  loaded ${route}`);
  if (route.startsWith("/mind")) {
    await page.waitForFunction(() => {
      const host = document.querySelector("canvas")?.parentElement?.parentElement;
      return host && Number(getComputedStyle(host).opacity) > 0.95;
    }, { timeout: 40000 });
  } else {
    await page.waitForSelector("main, #site-stats-strip, #home-stats", { timeout: 60000 });
  }
  await page.waitForTimeout(400);
  console.error(`  evaluate ${route} ${vp.width}`);

  const report = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    const found = [];
    if (document.documentElement.scrollWidth > vw + 1) {
      found.push({ kind: "overflow", detail: `scrollWidth ${document.documentElement.scrollWidth} > ${vw}` });
    }
    const visible = (el) => {
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
    const all = [...document.querySelectorAll("body *")].filter(visible);
    for (const el of all) {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      if (cs.position !== "fixed" && (r.right > vw + 2 || r.left < -2) && r.width < vw * 2) {
        const text = (el.innerText || "").trim().slice(0, 60);
        if (text) found.push({ kind: "extends", detail: `${el.tagName.toLowerCase()} "${text}" right ${Math.round(r.right)}` });
      }
      if ((cs.overflowX === "hidden" || cs.overflow === "hidden") && el.scrollWidth > el.clientWidth + 2 && (el.innerText || "").trim()) {
        found.push({ kind: "clipped", detail: `${el.tagName.toLowerCase()} "${(el.innerText || "").trim().slice(0, 50)}"` });
      }
    }

    const interactive = [...document.querySelectorAll("a, button, input, [role=button]")].filter(visible);
    for (const el of interactive) {
      const r = el.getBoundingClientRect();
      if (r.bottom < 0 || r.top > vh) continue;
      if (r.width < 32 || r.height < 32) {
        found.push({ kind: "tap", detail: `${el.tagName.toLowerCase()} "${(el.innerText || el.getAttribute("placeholder") || "").trim().slice(0, 40)}" ${Math.round(r.width)}x${Math.round(r.height)}` });
      }
    }

    const labels = [...document.querySelectorAll("#mind-nav a, #mind-nav span, #site-stats-strip a, #home-stats a, #home-stats > div, #creations a span:first-child")].filter(visible);
    for (const el of labels) {
      const cs = getComputedStyle(el);
      const line = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.3;
      if (el.getBoundingClientRect().height > line * 1.7) {
        found.push({ kind: "wrap", detail: `"${(el.innerText || "").trim().slice(0, 40)}"` });
      }
    }

    function lum(c) {
      const m = c.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      if (!m) return null;
      const f = (v) => {
        v /= 255;
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(+m[1]) + 0.7152 * f(+m[2]) + 0.0722 * f(+m[3]);
    }
    function bgOf(el) {
      let n = el;
      while (n) {
        const bg = getComputedStyle(n).backgroundColor;
        const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([0-9.]+))?/);
        if (m && (m[4] === undefined || Number(m[4]) > 0.8)) return bg;
        n = n.parentElement;
      }
      return "rgb(0, 0, 0)";
    }
    const texts = [...document.querySelectorAll("a, button, p, span, h1, h2, div")].filter((el) => {
      if (!visible(el)) return false;
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      return own;
    });
    for (const el of texts) {
      const cs = getComputedStyle(el);
      const fg = lum(cs.color);
      const bg = lum(bgOf(el));
      if (fg == null || bg == null) continue;
      const ratio = (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
      const size = parseFloat(cs.fontSize);
      const bold = Number(cs.fontWeight) >= 700;
      const need = size >= 18 || (bold && size >= 14) ? 3 : 4.5;
      if (ratio + 0.05 < need) {
        found.push({ kind: "contrast", detail: `"${(el.innerText || "").trim().slice(0, 40)}" ${ratio.toFixed(2)} < ${need} (${cs.color})` });
      }
    }

    const boxes = interactive.map((el) => ({ el, r: el.getBoundingClientRect(), text: (el.innerText || "").trim().slice(0, 30) }));
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i], b = boxes[j];
        if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
        const hit = !(a.r.right <= b.r.left + 1 || a.r.left >= b.r.right - 1 || a.r.bottom <= b.r.top + 1 || a.r.top >= b.r.bottom - 1);
        if (hit && a.r.width > 0 && b.r.width > 0) {
          found.push({ kind: "overlap", detail: `"${a.text}" ∩ "${b.text}"` });
        }
      }
    }
    return found;
  });

  for (const item of report) add({ route, width: vp.width, ...item });
  for (const err of consoleErrors) add({ route, width: vp.width, kind: "console", detail: err.slice(0, 180) });

  if (route.startsWith("/mind")) await auditMind(page, vp);
}

async function auditMind(page, vp) {
  const kinds = ["contemplation", "dream", "theme", "trading"];
  for (const kind of kinds) {
    const opened = await page.evaluate((kind) => {
      const canvas = document.querySelector("canvas");
      let el = canvas;
      while (el && !Object.keys(el).some((k) => k.startsWith("__reactFiber"))) el = el.parentElement;
      const fiberKey = Object.keys(el).find((k) => k.startsWith("__reactFiber"));
      let fiber = el[fiberKey];
      let found = null;
      const seen = new Set();
      function scan(f) {
        let s = f.memoizedState, i = 0;
        while (s && i < 40) {
          const v = s.memoizedState;
          if (v && typeof v === "object" && v.current && typeof v.current.graphData === "function") return v.current;
          s = s.next; i++;
        }
        return null;
      }
      function walk(f, d) {
        if (!f || seen.has(f) || d > 80 || found) return;
        seen.add(f);
        const g = scan(f); if (g) found = g;
        walk(f.child, d + 1); walk(f.sibling, d + 1);
      }
      let root = fiber; while (root?.return) root = root.return;
      walk(root.child || root, 0);
      const node = found.graphData().nodes.find((n) => n.type === kind || (kind === "trading" && (n.id === "trading::hub" || n.type === "trading")));
      if (!node) return null;
      const p = found.graph2ScreenCoords(node.x, node.y);
      return { x: p.x, y: p.y, label: node.label, type: node.type };
    }, kind);
    if (!opened) {
      add({ route: "/mind", width: vp.width, kind: "panel", detail: `no ${kind} node` });
      continue;
    }
    await page.mouse.click(opened.x, opened.y);
    await page.waitForTimeout(500);
    const panel = await page.evaluate(() => {
      const sheet = document.getElementById("mind-panel");
      if (!sheet) return { missing: true };
      const r = sheet.getBoundingClientRect();
      const close = document.getElementById("mind-panel-close");
      const cr = close?.getBoundingClientRect();
      const header = document.getElementById("mind-topbar")?.getBoundingClientRect();
      const title = sheet.querySelector("[data-panel-title]")?.getBoundingClientRect();
      const cs = getComputedStyle(sheet);
      const covered = title && header && title.top < header.bottom - 1 && Number(cs.zIndex) <= Number(getComputedStyle(document.getElementById("mind-topbar")).zIndex);
      return {
        missing: false,
        open: r.width > 40 && r.left < innerWidth - 10,
        fullWidth: innerWidth < 768 ? r.left <= 1 && r.top <= 1 && r.width >= innerWidth - 1 && r.height >= innerHeight - 1 : true,
        opaque: cs.backgroundColor === "rgb(0, 0, 0)" || cs.backgroundColor.startsWith("rgb(0, 0, 0)"),
        z: cs.zIndex,
        closeVisible: !!cr && cr.width >= 44 && cr.height >= 44 && cr.top >= 0 && cr.right <= innerWidth + 1,
        titleVisible: !!title && title.top >= 0 && title.bottom <= innerHeight,
        headerHidden: innerWidth < 768 ? getComputedStyle(document.getElementById("mind-topbar")).visibility === "hidden" : true,
        covered,
        scrollable: sheet.scrollHeight > sheet.clientHeight + 4 || sheet.scrollHeight <= innerHeight + 2,
        bodyLocked: getComputedStyle(document.body).overflow === "hidden" || getComputedStyle(document.documentElement).overflow === "hidden",
      };
    });
    if (panel.missing || !panel.open) add({ route: "/mind", width: vp.width, kind: "panel", detail: `${kind} panel did not open` });
    else {
      if (!panel.fullWidth) add({ route: "/mind", width: vp.width, kind: "panel", detail: `${kind} panel is not a full-screen sheet` });
      if (!panel.opaque) add({ route: "/mind", width: vp.width, kind: "panel", detail: `${kind} panel background is not opaque` });
      if (!panel.closeVisible) add({ route: "/mind", width: vp.width, kind: "panel", detail: `${kind} close button missing or smaller than 44px` });
      if (!panel.titleVisible) add({ route: "/mind", width: vp.width, kind: "panel", detail: `${kind} title is not fully visible` });
      if (!panel.headerHidden) add({ route: "/mind", width: vp.width, kind: "panel", detail: `${kind} header stays visible over the sheet` });
      if (panel.covered) add({ route: "/mind", width: vp.width, kind: "panel", detail: `${kind} title sits under the header` });
      if (!panel.bodyLocked) add({ route: "/mind", width: vp.width, kind: "panel", detail: "body scroll is not locked" });
    }
    const closeAt = await page.evaluate(() => {
      const close = document.getElementById("mind-panel-close");
      if (!close) return null;
      const r = close.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    if (closeAt) await page.mouse.click(closeAt.x, closeAt.y);
    await page.waitForTimeout(300);
  }

  const search = page.locator("#mind-search input");
  if (await search.count()) {
    await search.fill("dream");
    await page.waitForTimeout(400);
    const searchBox = await page.evaluate(() => {
      const input = document.querySelector("#mind-search input");
      const r = input.getBoundingClientRect();
      return { h: r.height, w: r.width, right: r.right, vw: innerWidth };
    });
    if (searchBox.h < 32) add({ route: "/mind", width: vp.width, kind: "tap", detail: `search ${Math.round(searchBox.w)}x${Math.round(searchBox.h)}` });
    if (searchBox.right > searchBox.vw + 1) add({ route: "/mind", width: vp.width, kind: "overflow", detail: "search extends past viewport" });
    await search.fill("");
  }
}

async function runEngine(name, launcher, executablePath) {
  const browser = await launcher.launch({
    headless: true,
    ...(executablePath ? { executablePath, args: ["--no-sandbox"] } : {}),
  });
  for (const vp of WIDTHS) {
    for (const route of ROUTES) {
      const page = await browser.newPage({
        viewport: { width: vp.width, height: vp.height },
        deviceScaleFactor: vp.mobile ? 3 : 1,
        isMobile: vp.mobile && name === "chromium",
        hasTouch: vp.mobile,
      });
      try {
        console.error(`audit ${name} ${route} ${vp.width}`);
        await auditPage(page, route, vp);
      } catch (err) {
        add({ route, width: vp.width, kind: "crash", detail: `${name}: ${String(err).slice(0, 180)}` });
      }
      await page.close();
    }
  }
  await browser.close();
}

const engines = [];
engines.push(runEngine("chromium", chromium, process.env.CHROME_PATH || "/usr/bin/google-chrome"));
try {
  const probe = await webkit.launch({ headless: true });
  await probe.close();
  engines.push(runEngine("webkit", webkit));
} catch (err) {
  console.log("webkit unavailable, chromium only:", String(err).slice(0, 200));
}
for (const engine of engines) await engine;

const unique = [];
const seen = new Set();
for (const issue of issues) {
  const key = `${issue.route}|${issue.width}|${issue.kind}|${issue.detail}`;
  if (seen.has(key)) continue;
  seen.add(key);
  unique.push(issue);
}
writeFileSync("/tmp/responsive-audit.json", JSON.stringify(unique, null, 2));
const counts = {};
for (const issue of unique) counts[issue.kind] = (counts[issue.kind] || 0) + 1;
console.log(JSON.stringify({ total: unique.length, counts }, null, 2));
for (const issue of unique.slice(0, 80)) console.log(`${issue.route} ${issue.width} ${issue.kind}: ${issue.detail}`);
process.exit(unique.length ? 1 : 0);
