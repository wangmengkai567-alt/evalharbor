const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const client = await ctx.newCDPSession(page);
  await page.goto("http://127.0.0.1:6006/?workspace=1&view=experiments", { waitUntil: "networkidle" });
  await page.waitForTimeout(2200);

  await client.send("Tracing.start", { categories: "devtools.timeline,disabled-by-default-devtools.timeline,blink.user_timing", transferMode: "ReturnAsStream" });
  const clickAt = await page.evaluate(() => { window.__click = performance.now(); return window.__click; });
  await page.click('.console-sidebar nav button:has-text("评估分析")');
  await page.waitForTimeout(1400);
  const done = new Promise((res) => client.once("Tracing.tracingComplete", res));
  await client.send("Tracing.end");
  const { stream } = await done;
  let raw = "";
  for (;;) { const c = await client.send("IO.read", { handle: stream }); raw += c.data || ""; if (c.eof) break; }
  await client.send("IO.close", { handle: stream });
  const events = (JSON.parse(raw).traceEvents || []).filter((e) => e.ph === "X" && typeof e.dur === "number");
  const base = Math.min(...events.filter((e) => e.ts > 0).map((e) => e.ts));
  const layout = events.filter((e) => e.name === "Layout" || e.name === "UpdateLayoutTree")
    .map((e) => ({ name: e.name, t: +((e.ts - base) / 1000).toFixed(1), dur: +(e.dur / 1000).toFixed(1) }))
    .filter((e) => e.dur > 1.5)
    .sort((a, b) => a.t - b.t);
  console.log("layout/style passes >1.5ms in order:");
  console.log(layout.map((e) => `${e.name === "Layout" ? "L" : "S"}@${e.t}ms:${e.dur}`).join("  "));
  console.log("count:", layout.length, "total:", layout.reduce((a, b) => a + b.dur, 0).toFixed(1));
  await browser.close();
})();
