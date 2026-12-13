const { chromium } = require("playwright");

(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto("http://127.0.0.1:6006/", { waitUntil: "networkidle" });
  await page.waitForTimeout(2500);

  const info = await page.evaluate(async () => {
    const content = document.querySelector(".console-content");
    const t0 = performance.now();
    const vt = content.startViewTransition(() => { /* noop: measure pure transition cost */ });
    await vt.ready;
    const anims = document.getAnimations()
      .filter((a) => a.effect && a.effect.pseudoElement && a.effect.pseudoElement.includes("view-transition"))
      .map((a) => ({
        pseudo: a.effect.pseudoElement,
        dur: a.effect.getTiming().duration,
        delay: a.effect.getTiming().delay,
        endTime: a.effect.getComputedTiming().endTime,
        name: a.animationName,
      }));
    const tReady = performance.now() - t0;
    await vt.finished;
    return { tReady: +tReady.toFixed(1), tFinished: +(performance.now() - t0).toFixed(1), anims };
  });
  console.log(JSON.stringify(info, null, 1));
  await browser.close();
})();
