const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto("http://127.0.0.1:6006/", { waitUntil: "networkidle" });
  await page.waitForTimeout(1400);
  const info = await page.evaluate(async () => {
    const content = document.querySelector(".console-content");
    const t = content.startViewTransition(() => {
      content.innerHTML = '<div style="height:100%;background:#1e3a8a"></div>';
    });
    const snapshot = () => document.getAnimations()
      .filter((a) => a.effect && a.effect.pseudoElement)
      .map((a) => ({ pseudo: a.effect.pseudoElement, dur: Math.round(a.effect.getTiming().duration), target: a.effect.target?.className || a.effect.target?.tagName }));
    await new Promise((r) => setTimeout(r, 60));
    const during = snapshot();
    await t.finished;
    return { during, ready: !!t.ready, finished: !!t.finished };
  });
  console.log(JSON.stringify(info, null, 1));
  await browser.close();
})();
