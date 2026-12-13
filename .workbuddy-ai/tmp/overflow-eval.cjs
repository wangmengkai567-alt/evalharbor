const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11"] });
  for (const [w, h] of [[1440, 900], [1920, 1080], [1280, 800]]) {
    const page = await browser.newPage({ viewport: { width: w, height: h } });
    await page.goto("http://127.0.0.1:6006/?workspace=1&view=evaluation", { waitUntil: "networkidle" });
    await page.waitForTimeout(2200);
    const r = await page.evaluate(() => {
      const c = document.querySelector(".console-content");
      const fish = document.querySelector(".fishbone");
      const card = document.querySelector(".eval-fishbone-card");
      const panel = document.querySelector(".panel");
      const cs = fish ? getComputedStyle(fish) : null;
      return {
        contentScroll: c.scrollWidth, contentClient: c.clientWidth,
        fishW: fish ? Math.round(fish.getBoundingClientRect().width) : null,
        fishScroll: fish?.scrollWidth,
        cols: cs?.gridTemplateColumns,
        padding: cs?.padding,
        cardW: card ? Math.round(card.getBoundingClientRect().width) : null,
        panelW: panel ? Math.round(panel.getBoundingClientRect().width) : null,
      };
    });
    console.log(`${w}x${h}`, JSON.stringify(r));
    await page.close();
  }
  await browser.close();
})();
