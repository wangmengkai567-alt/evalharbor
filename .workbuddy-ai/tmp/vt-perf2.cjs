const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
  for (const mode of ["vt", "fallback"]) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    if (mode === "fallback") await page.addInitScript(() => { delete Element.prototype.startViewTransition; });
    await page.goto("http://127.0.0.1:6006/", { waitUntil: "networkidle" });
    await page.waitForTimeout(1800);
    const r = await page.evaluate(async () => {
      const nav = [...document.querySelectorAll(".console-nav button")];
      const marks = [];
      let last = performance.now();
      let on = true;
      const tick = (now) => { marks.push({ t: now - last, at: performance.now() }); last = now; if (on) requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
      const clickAt = [];
      for (const i of [1, 2, 0, 3]) {
        clickAt.push(performance.now());
        nav[i].click();
        await new Promise((r) => setTimeout(r, 700));
      }
      on = false;
      // attribute the worst frame to the nearest click
      const worst = marks.slice(1).sort((a, b) => b.t - a.t)[0];
      return { worst: +worst.t.toFixed(1), marks: marks.length, clicks: clickAt.length };
    });
    console.log(mode, JSON.stringify(r));
    await ctx.close();
  }
  await browser.close();
})();
