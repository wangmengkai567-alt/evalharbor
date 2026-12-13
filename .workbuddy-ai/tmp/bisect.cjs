const { chromium } = require("playwright");
const VARIANTS = [
  ["baseline", ""],
  ["no-minmax", ".fishbone{grid-template-columns:repeat(5,minmax(0,1fr))!important}"],
  ["no-pseudo", ".fishbone::before,.fishbone::after,.fish-item::before,.fish-item::after{display:none!important}"],
  ["no-subwrap", ".sub-fishbone-wrap{display:none!important}"],
  ["flat-rows", ".fish-item{grid-template-rows:auto!important}"],
  ["no-shadow", ".fishbone *{box-shadow:none!important;filter:none!important}"],
];
(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
  for (const [name, css] of VARIANTS) {
    const results = [];
    for (let r = 0; r < 2; r++) {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await ctx.newPage();
      const client = await ctx.newCDPSession(page);
      await page.goto("http://127.0.0.1:6006/?workspace=1&view=experiments", { waitUntil: "networkidle" });
      await page.waitForTimeout(2000);
      if (css) await page.addStyleTag({ content: css });
      await client.send("Tracing.start", { categories: "devtools.timeline", transferMode: "ReturnAsStream" });
      await page.click('.console-sidebar nav button:has-text("评估分析")');
      await page.waitForTimeout(1200);
      const done = new Promise((res) => client.once("Tracing.tracingComplete", res));
      await client.send("Tracing.end");
      const { stream } = await done;
      let raw = "";
      for (;;) { const c = await client.send("IO.read", { handle: stream }); raw += c.data || ""; if (c.eof) break; }
      await client.send("IO.close", { handle: stream });
      const ev = (JSON.parse(raw).traceEvents || []).filter((e) => e.ph === "X" && e.name === "Layout");
      results.push(+(Math.max(0, ...ev.map((e) => e.dur / 1000))).toFixed(1));
      await ctx.close();
    }
    console.log(name.padEnd(12), "max layout pass:", results.join(" / "), "ms");
  }
  await browser.close();
})();
