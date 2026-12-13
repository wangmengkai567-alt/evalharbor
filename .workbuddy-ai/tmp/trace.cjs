const { chromium } = require("playwright");

const TARGET = process.argv[2] || "评估分析";
const VT = process.argv[3] || "on";
const RUNS = 3;

(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
  const agg = new Map();
  let framesTotal = [];
  for (let r = 0; r < RUNS; r++) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    if (VT === "off") await page.addInitScript(() => { delete Element.prototype.startViewTransition; });
    const client = await ctx.newCDPSession(page);
    await page.goto("http://127.0.0.1:6006/", { waitUntil: "networkidle" });
    await page.waitForTimeout(2200);

    await client.send("Tracing.start", {
      categories: "devtools.timeline,disabled-by-default-devtools.timeline,blink.user_timing,latencyInfo",
      transferMode: "ReturnAsStream",
    });
    await page.evaluate(() => { window.__f = []; let l = performance.now(); const t = (n) => { window.__f.push(n - l); l = n; if (window.__f.length < 400) requestAnimationFrame(t); }; requestAnimationFrame(t); });
    await page.click(`.console-sidebar nav button:has-text("${TARGET}")`);
    await page.waitForTimeout(1500);
    const frames = await page.evaluate(() => window.__f.slice(1));

    const done = new Promise((res) => client.once("Tracing.tracingComplete", res));
    await client.send("Tracing.end");
    const { stream } = await done;
    let raw = "";
    for (;;) {
      const chunk = await client.send("IO.read", { handle: stream });
      raw += chunk.data || "";
      if (chunk.eof) break;
    }
    await client.send("IO.close", { handle: stream });
    const events = JSON.parse(raw).traceEvents || JSON.parse(raw);
    for (const e of events) {
      if (e.ph !== "X" || typeof e.dur !== "number") continue;
      if (!["UpdateLayoutTree", "Layout", "Paint", "PrePaint", "CompositeLayers", "RasterTask", "FunctionCall", "FireAnimationFrame", "Layerize", "Commit", "ScheduleStyleRecalculation"].includes(e.name)) continue;
      agg.set(e.name, (agg.get(e.name) || 0) + e.dur / 1000);
    }
    framesTotal.push(Math.round(Math.max(...frames)));
    await ctx.close();
  }
  await browser.close();
  const rows = [...agg.entries()].map(([k, v]) => [k, +(v / RUNS).toFixed(1)]).sort((a, b) => b[1] - a[1]);
  console.log(`${TARGET} vt=${VT} worstFrame(median): ${framesTotal.sort((a,b)=>a-b)[Math.floor(RUNS/2)]}ms`);
  rows.forEach(([k, v]) => console.log(String(v).padStart(7) + "ms  " + k));
})();
