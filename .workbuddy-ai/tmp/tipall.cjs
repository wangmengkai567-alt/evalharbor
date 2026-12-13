const { chromium } = require("playwright");
(async () => {
  const b = await chromium.launch({ args: ["--use-angle=d3d11"] });
  const bad = [];
  for (const [w,h] of [[1920,1080],[1600,900],[1440,900]]) {
    const ctx = await b.newContext({ viewport:{width:w,height:h} });
    const p = await ctx.newPage();
    for (const [n,q] of [["evaluation","?view=evaluation"],["trace","?view=trace"]]) {
      await p.goto("http://127.0.0.1:5173/"+q, { waitUntil:"networkidle" });
      await p.waitForTimeout(1600);
      const n2 = await p.locator(".has-metric-tooltip").count();
      for (let i = 0; i < n2; i++) {
        const el = p.locator(".has-metric-tooltip").nth(i);
        if (!(await el.isVisible())) continue;
        try { await el.hover({ timeout: 800 }); } catch { continue; }
        await p.waitForTimeout(120);
        const r = await p.evaluate(() => {
          const out = [];
          for (const t of document.querySelectorAll(".metric-tooltip")) {
            if (parseFloat(getComputedStyle(t).opacity) < 0.5) continue;
            const bb = t.getBoundingClientRect();
            if (bb.right > window.innerWidth + 1 || bb.left < -1) out.push({ l: Math.round(bb.left), r: Math.round(bb.right) });
          }
          return out;
        });
        if (r.length) bad.push(`${n}-${w} idx${i}: ${JSON.stringify(r)}`);
      }
    }
    await ctx.close();
  }
  console.log(bad.length ? bad.join("\n") : "no tooltip overflows the viewport");
  await b.close();
})();
