const { chromium } = require("playwright");
const VARIANTS = [
  ["baseline", ""],
  ["no-fishbone", ".eval-fishbone-card{display:none!important}"],
  ["no-assessment", ".eval-assessment-card{display:none!important}"],
  ["no-cards", ".panel .card{display:none!important}"],
];
(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
  for (const [name, css] of VARIANTS) {
    const rows = [];
    for (let r = 0; r < 3; r++) {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await ctx.newPage();
      const client = await ctx.newCDPSession(page);
      await page.goto("http://127.0.0.1:6006/?workspace=1&view=experiments", { waitUntil: "networkidle" });
      await page.waitForTimeout(2000);
      if (css) await page.addStyleTag({ content: css });
      await client.send("Performance.enable");
      const b = await client.send("Performance.getMetrics");
      await page.evaluate(() => { window.__f = []; let l = performance.now(); const t = (n) => { window.__f.push(n - l); l = n; if (window.__f.length < 300) requestAnimationFrame(t); }; requestAnimationFrame(t); });
      await page.click('.console-sidebar nav button:has-text("评估分析")');
      await page.waitForTimeout(1400);
      const a = await client.send("Performance.getMetrics");
      const pick = (m, k) => m.metrics.find((x) => x.name === k)?.value ?? 0;
      const frames = await page.evaluate(() => window.__f.slice(1));
      rows.push({
        layout: +((pick(a, "LayoutDuration") - pick(b, "LayoutDuration")) * 1000).toFixed(1),
        style: +((pick(a, "RecalcStyleDuration") - pick(b, "RecalcStyleDuration")) * 1000).toFixed(1),
        script: +((pick(a, "ScriptDuration") - pick(b, "ScriptDuration")) * 1000).toFixed(1),
        worst: Math.round(Math.max(...frames)),
        nodes: pick(a, "Nodes"),
      });
      await ctx.close();
    }
    const med = (k) => { const s = rows.map((r) => r[k]).sort((x, y) => x - y); return s[1]; };
    console.log(name.padEnd(15), JSON.stringify({ layout: med("layout"), style: med("style"), script: med("script"), worst: med("worst"), nodes: rows[0].nodes }));
  }
  await browser.close();
})();
