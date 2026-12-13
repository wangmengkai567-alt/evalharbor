const { chromium } = require("playwright");
const GPU = { args: ["--enable-gpu-rasterization", "--enable-zero-copy", "--ignore-gpu-blocklist", "--use-angle=d3d11"] };
(async () => {
  const browser = await chromium.launch(GPU);
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await page.goto("http://localhost:5173/", { waitUntil: "networkidle" });
  await page.waitForTimeout(1500);
  const r = await page.evaluate(async () => {
    const frames = []; let last = performance.now(); const start = last;
    await new Promise((res) => {
      const tick = (now) => { frames.push(+(now - last).toFixed(1)); last = now; if (now - start > 4000) res(); else requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
    });
    const f = frames.slice(1).sort((a, b) => a - b);
    const long = frames.slice(1).filter((x) => x > 32);
    return {
      count: f.length,
      p50: f[Math.floor(f.length * 0.5)],
      p90: f[Math.floor(f.length * 0.9)],
      p99: f[Math.floor(f.length * 0.99)],
      max: f[f.length - 1],
      longCount: long.length,
      longSamples: long.slice(0, 12),
    };
  });
  console.log(JSON.stringify(r, null, 1));
  await browser.close();
})();
