const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text().slice(0, 120)); });
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("http://127.0.0.1:6006/", { waitUntil: "networkidle" });
  await page.waitForTimeout(1800);

  const result = await page.evaluate(async () => {
    const nav = [...document.querySelectorAll(".console-nav button")];
    const frames = [];
    let last = performance.now();
    let running = true;
    const tick = (now) => { frames.push(now - last); last = now; if (running) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);

    const targets = [1, 2, 3, 4, 5, 0];
    for (const i of targets) {
      nav[i].click();
      await new Promise((r) => setTimeout(r, 420));
    }
    running = false;
    const f = frames.slice(1).sort((a, b) => a - b);
    const avg = f.reduce((a, b) => a + b, 0) / f.length;
    return {
      frames: f.length,
      fps: +(1000 / avg).toFixed(1),
      p50: +f[Math.floor(f.length * 0.5)].toFixed(1),
      p95: +f[Math.floor(f.length * 0.95)].toFixed(1),
      max: +f[f.length - 1].toFixed(1),
      over32: f.filter((x) => x > 32).length,
    };
  });
  console.log("during 6 navigations:", JSON.stringify(result));
  console.log("errors:", errors.length ? errors.slice(0, 4) : "none");
  await browser.close();
})();
