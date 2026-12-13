const { chromium } = require("playwright");
const GPU = { args: ["--enable-gpu-rasterization", "--enable-zero-copy", "--ignore-gpu-blocklist", "--use-angle=d3d11"] };
const cases = [
  ["baseline", ""],
  ["no-aurora", ".aurora{display:none!important}"],
  ["no-particles", ".particle-field{display:none!important}"],
  ["no-card-blur", ".dashboard-card,.card,.dataset-card{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}"],
  ["no-glass-before", ".glass::before{display:none!important}"],
  ["no-hero", ".dashboard-hero{display:none!important}"],
];
(async () => {
  const browser = await chromium.launch(GPU);
  for (const [name, css] of cases) {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    await page.goto("http://localhost:5173/", { waitUntil: "networkidle" });
    await page.waitForTimeout(1200);
    if (css) await page.addStyleTag({ content: css });
    await page.waitForTimeout(600);
    const r = await page.evaluate(async () => {
      const frames = [];
      let last = performance.now();
      const start = last;
      await new Promise((res) => {
        const tick = (now) => {
          frames.push(now - last);
          last = now;
          if (now - start > 2200) res();
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      const f = frames.slice(1).sort((a, b) => a - b);
      const avg = f.reduce((a, b) => a + b, 0) / f.length;
      return { fps: +(1000 / avg).toFixed(1), p95: +f[Math.floor(f.length * 0.95)].toFixed(1) };
    });
    console.log(name.padEnd(18), JSON.stringify(r));
    await page.close();
  }
  await browser.close();
})();
