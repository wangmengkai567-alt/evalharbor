const { chromium } = require("playwright");

const RUNS = 6;

(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
  const rows = [];
  for (let r = 0; r < RUNS; r++) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    await page.addInitScript(() => {
      const orig = Element.prototype.startViewTransition;
      Element.prototype.startViewTransition = function (cb) {
        const t0 = performance.now();
        const vt = orig.call(this, () => { window.__cbStart = performance.now() - t0; const x = cb(); window.__cbEnd = performance.now() - t0; return x; });
        vt.ready.then(() => { window.__ready = performance.now() - t0; });
        vt.finished.then(() => { window.__fin = performance.now() - t0; }).catch(() => {});
        window.__vt0 = t0;
        return vt;
      };
    });
    await page.goto("http://127.0.0.1:6006/", { waitUntil: "networkidle" });
    await page.waitForTimeout(2500);
    await page.evaluate(() => { window.__vt0 = undefined; window.__cbStart = undefined; window.__cbEnd = undefined; window.__ready = undefined; window.__fin = undefined; });
    const t = Date.now();
    await page.click('.console-sidebar nav button:has-text("评估分析")');
    await page.waitForTimeout(1200);
    const m = await page.evaluate(() => ({ cbStart: window.__cbStart, cbEnd: window.__cbEnd, ready: window.__ready, fin: window.__fin }));
    rows.push({
      cbStart: m.cbStart ? +m.cbStart.toFixed(1) : null,
      cbDur: m.cbEnd && m.cbStart ? +(m.cbEnd - m.cbStart).toFixed(1) : null,
      ready: m.ready ? +m.ready.toFixed(1) : null,
      fin: m.fin ? +m.fin.toFixed(1) : null,
    });
    await ctx.close();
  }
  await browser.close();
  console.log(JSON.stringify(rows));
})();
