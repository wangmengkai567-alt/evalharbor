const { chromium } = require("playwright");

const PHASES = ["UpdateLayoutTree", "Layout", "Paint", "PrePaint", "CompositeLayers", "RasterTask", "Layerize", "Commit"];

(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const client = await ctx.newCDPSession(page);
  await page.goto("http://127.0.0.1:6006/", { waitUntil: "networkidle" });
  await page.waitForTimeout(2400);

  const capture = async (label) => {
    await client.send("Tracing.start", { categories: "devtools.timeline,disabled-by-default-devtools.timeline", transferMode: "ReturnAsStream" });
    await page.click(`.console-sidebar nav button:has-text("${label}")`);
    await page.waitForTimeout(900);
    const done = new Promise((res) => client.once("Tracing.tracingComplete", res));
    await client.send("Tracing.end");
    const { stream } = await done;
    let raw = "";
    for (;;) { const c = await client.send("IO.read", { handle: stream }); raw += c.data || ""; if (c.eof) break; }
    await client.send("IO.close", { handle: stream });
    const ev = (JSON.parse(raw).traceEvents || []).filter((e) => e.ph === "X" && typeof e.dur === "number");
    const out = {};
    for (const p of PHASES) {
      const list = ev.filter((e) => e.name === p).map((e) => e.dur / 1000);
      out[p] = { total: +list.reduce((a, b) => a + b, 0).toFixed(1), max: +(Math.max(0, ...list)).toFixed(1) };
    }
    return out;
  };

  const first = await capture("评估分析");
  await page.click('.console-sidebar nav button:has-text("首页")');
  await page.waitForTimeout(800);
  const second = await capture("评估分析");

  console.log("first :", JSON.stringify(first));
  console.log("second:", JSON.stringify(second));
  await browser.close();
})();
