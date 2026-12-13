const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2 });
  await page.goto("http://localhost:5173/", { waitUntil: "networkidle" });
  await page.waitForTimeout(1000);
  const info = await page.evaluate(() => {
    const el = document.querySelector(".hero-orb-sphere");
    const cs = getComputedStyle(el);
    const before = getComputedStyle(el, "::before");
    return {
      display: cs.display, radius: cs.borderRadius, w: cs.width, h: cs.height,
      overflow: cs.overflow, bgClip: cs.backgroundClip, filter: cs.filter,
      beforeW: before.width, beforeH: before.height, beforeLeft: before.left, beforeTop: before.top,
      beforeFilter: before.filter, beforeRadius: before.borderRadius,
      beforeBg: before.background.slice(0, 160),
    };
  });
  console.log(JSON.stringify(info, null, 2));
  await browser.close();
})();
