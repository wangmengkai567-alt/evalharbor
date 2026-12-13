const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await page.goto("http://localhost:5173/", { waitUntil: "networkidle" });
  await page.waitForTimeout(2000);

  const measure = async (label, ms = 3000) => {
    const r = await page.evaluate(async (ms) => {
      const frames = [];
      let last = performance.now();
      await new Promise((res) => {
        const tick = (now) => {
          frames.push(now - last);
          last = now;
          if (now - frames.start > ms) res();
          else requestAnimationFrame(tick);
        };
        frames.start = performance.now();
        requestAnimationFrame(tick);
      });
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
    }, ms);
    console.log(label, JSON.stringify(r));
  };

  await measure("home-idle");
  // hover across cards
  await page.mouse.move(400, 400);
  await measure("home-hover");
  // navigate to trace and measure
  await page.evaluate(() => [...document.querySelectorAll(".console-sidebar nav button")][3].click());
  await page.waitForTimeout(900);
  await measure("trace-idle");

  const metrics = await page.evaluate(() => {
    const nav = performance.getEntriesByType("navigation")[0];
    return {
      dcl: Math.round(nav.domContentLoadedEventEnd),
      load: Math.round(nav.loadEventEnd),
      domNodes: document.querySelectorAll("*").length,
      canvases: document.querySelectorAll("canvas").length,
    };
  });
  console.log("page", JSON.stringify(metrics));
  await browser.close();
})();
