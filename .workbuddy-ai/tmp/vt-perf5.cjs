const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto("http://127.0.0.1:6006/", { waitUntil: "networkidle" });
  await page.waitForTimeout(2200);
  const r = await page.evaluate(async () => {
    const nav = [...document.querySelectorAll(".console-nav button")];
    // warm up one round trip so we measure steady state
    nav[1].click(); await new Promise((r) => setTimeout(r, 600)); nav[0].click(); await new Promise((r) => setTimeout(r, 700));
    const frames = [];
    let last = performance.now(), on = true;
    const tick = (now) => { frames.push(now - last); last = now; if (on) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
    for (const i of [1, 2, 3, 4, 5, 0]) { nav[i].click(); await new Promise((r) => setTimeout(r, 420)); }
    on = false;
    const f = frames.slice(1).sort((a, b) => a - b);
    const avg = f.reduce((a, b) => a + b, 0) / f.length;
    return { fps: +(1000 / avg).toFixed(1), p50: +f[Math.floor(f.length * 0.5)].toFixed(1), p95: +f[Math.floor(f.length * 0.95)].toFixed(1), max: +f[f.length - 1].toFixed(1), over32: f.filter((x) => x > 32).length, total: f.length };
  });
  console.log(JSON.stringify(r));
  await browser.close();
})();
