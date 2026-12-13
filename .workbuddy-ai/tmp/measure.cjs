/* Measure real layout metrics per page / resolution, and shoot "before" screenshots. */
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const BASE = "http://127.0.0.1:5173/";
const OUT = "D:/My_workspace/A2E/.workbuddy-ai/screenshots/fix";
const TAG = process.argv[2] || "before";

const PAGES = [
  ["home", ""],
  ["tasks", "?view=tasks"],
  ["experiments", "?view=experiments"],
  ["trace", "?view=trace"],
  ["evaluation", "?view=evaluation"],
  ["datasets", "?view=datasets"],
];
const SIZES = [
  [1920, 1080],
  [1600, 900],
  [1440, 900],
];

/* the widest visible content block on each page — what a user perceives as "the content area" */
const PROBE = () => {
  const pick = (sel) => document.querySelector(sel);
  const box = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return null;
    return { l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) };
  };
  const main = pick(".console-main");
  const content = pick(".console-content");
  const mb = box(main);
  const cb = box(content);

  // deepest "primary column" wrappers, in the order the app defines them
  const candidates = [
    ".dashboard", ".console-page", ".workspace", ".panel-inner", ".sstack",
    ".dataset-layout", ".workspace-result-header", ".dashboard-hero",
  ];
  const cols = {};
  for (const sel of candidates) {
    const b = box(pick(sel));
    if (b) cols[sel] = b;
  }

  // widest card actually rendered inside the scroll area
  let widest = null;
  for (const el of content ? content.querySelectorAll(".dashboard-card, .card, .panel, .scard-card, .catalog-list, .console-history, .dataset-card") : []) {
    const b = box(el);
    if (b && (!widest || b.w > widest.w)) widest = b;
  }

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const contentW = cb ? cb.w : 0;
  const colW = widest ? widest.w : 0;
  const gapL = widest ? widest.l - (cb ? cb.l : 0) : 0;
  const gapR = widest ? (cb ? cb.r : vw) - widest.r : 0;

  return {
    vw, vh,
    main: mb, content: cb, cols, widest,
    contentW,
    colW,
    fillRatio: contentW ? +(colW / contentW).toFixed(3) : 0,
    sideGap: [gapL, gapR],
    sideGapTotal: gapL + gapR,
    contentH: cb ? cb.h : 0,
    scrollH: content ? content.scrollHeight : 0,
    verticalFill: cb ? +(content.scrollHeight / cb.h).toFixed(3) : 0,
  };
};

(async () => {
  const dir = path.join(OUT, TAG);
  fs.mkdirSync(dir, { recursive: true });
  const browser = await chromium.launch({ args: ["--use-angle=d3d11"] });
  const report = {};
  const errors = [];
  for (const [w, h] of SIZES) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    page.on("console", (m) => { if (m.type() === "error") errors.push(`[${w}] ${m.text()}`); });
    page.on("pageerror", (e) => errors.push(`[${w}] pageerror: ${e.message}`));
    for (const [name, qs] of PAGES) {
      await page.goto(BASE + qs, { waitUntil: "networkidle" });
      await page.waitForTimeout(1800);
      report[`${name}-${w}`] = await page.evaluate(PROBE);
      await page.screenshot({ path: path.join(dir, `${name}-${w}.png`), fullPage: false });
    }
    await ctx.close();
  }
  await browser.close();
  fs.writeFileSync(path.join(dir, "metrics.json"), JSON.stringify(report, null, 2));

  // compact table
  const rows = Object.entries(report).map(([k, v]) =>
    `${k.padEnd(20)} content=${String(v.contentW).padStart(5)} col=${String(v.colW).padStart(5)} fill=${v.fillRatio} sideGap=${v.sideGap.join("+")}=${v.sideGapTotal} vFill=${v.verticalFill}`);
  console.log(rows.join("\n"));
  console.log("errors:", errors.length ? errors.join("\n") : "none");
})();
