const { chromium } = require("playwright");

(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const client = await ctx.newCDPSession(page);
  await page.goto("http://127.0.0.1:6006/", { waitUntil: "networkidle" });
  await page.waitForTimeout(2400);

  const measure = async (label) => {
    await client.send("Tracing.start", { categories: "devtools.timeline", transferMode: "ReturnAsStream" });
    await page.evaluate(() => { window.__f = []; let l = performance.now(); const t = (n) => { window.__f.push(n - l); l = n; if (window.__f.length < 300) requestAnimationFrame(t); }; requestAnimationFrame(t); });
    await page.click(`.console-sidebar nav button:has-text("${label}")`);
    await page.waitForTimeout(900);
    const frames = await page.evaluate(() => window.__f.slice(1));
    const done = new Promise((res) => client.once("Tracing.tracingComplete", res));
    await client.send("Tracing.end");
    const { stream } = await done;
    let raw = "";
    for (;;) { const c = await client.send("IO.read", { handle: stream }); raw += c.data || ""; if (c.eof) break; }
    await client.send("IO.close", { handle: stream });
    const ev = (JSON.parse(raw).traceEvents || []).filter((e) => e.ph === "X");
    const layout = ev.filter((e) => e.name === "Layout").map((e) => e.dur / 1000);
    const style = ev.filter((e) => e.name === "UpdateLayoutTree").map((e) => e.dur / 1000);
    return {
      worstFrame: Math.round(Math.max(...frames)),
      maxLayout: +(Math.max(0, ...layout)).toFixed(1),
      layoutTotal: +layout.reduce((a, b) => a + b, 0).toFixed(1),
      styleTotal: +style.reduce((a, b) => a + b, 0).toFixed(1),
      layoutPasses: layout.filter((x) => x > 1).length,
    };
  };

  console.log("eval 1st:", JSON.stringify(await measure("评估分析")));
  await page.click('.console-sidebar nav button:has-text("首页")');
  await page.waitForTimeout(800);
  console.log("eval 2nd:", JSON.stringify(await measure("评估分析")));
  await page.click('.console-sidebar nav button:has-text("首页")');
  await page.waitForTimeout(800);
  console.log("eval 3rd:", JSON.stringify(await measure("评估分析")));
  await browser.close();
})();
