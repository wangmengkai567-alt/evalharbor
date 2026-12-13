const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto("http://localhost:5173/", { waitUntil: "networkidle" });
  await page.waitForTimeout(1200);

  const result = await page.evaluate(async () => {
    const nav = document.querySelector(".console-sidebar nav");
    const buttons = [...nav.querySelectorAll("button")];
    const glider = document.querySelector(".nav-glider");
    const samples = [];
    const read = () => {
      const m = new DOMMatrixReadOnly(getComputedStyle(glider).transform);
      return { y: +m.m42.toFixed(1), sy: +m.d.toFixed(3) };
    };
    samples.push({ t: 0, ...read() });
    const t0 = performance.now();
    // click 执行轨迹 (index 3)
    buttons[3].click();
    await new Promise((resolve) => {
      const tick = () => {
        samples.push({ t: Math.round(performance.now() - t0), ...read() });
        if (performance.now() - t0 < 900) requestAnimationFrame(tick);
        else resolve();
      };
      requestAnimationFrame(tick);
    });
    return {
      gliderCount: document.querySelectorAll(".nav-glider").length,
      samples: samples.filter((_, i) => i % 2 === 0),
      finalAria: buttons.map((b) => b.getAttribute("aria-current")),
    };
  });
  console.log(JSON.stringify(result, null, 1));
  await browser.close();
})();
