const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await page.goto("http://localhost:5173/", { waitUntil: "networkidle" });
  await page.waitForTimeout(1200);
  const card = await page.$(".dashboard-stat");
  const box = await card.boundingBox();
  await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.35);
  await page.waitForTimeout(600);
  const info = await page.evaluate(() => {
    const el = document.querySelector(".dashboard-stat");
    const before = getComputedStyle(el, "::before");
    const after = getComputedStyle(el, "::after");
    const cs = getComputedStyle(el);
    return {
      hover: el.matches(":hover"),
      cls: el.className,
      mx: cs.getPropertyValue("--mx"), my: cs.getPropertyValue("--my"),
      rx: cs.getPropertyValue("--rx"), ry: cs.getPropertyValue("--ry"),
      afterOpacity: after.opacity, afterZ: after.zIndex, afterContent: after.content,
      afterBg: after.background.slice(0, 80),
      beforeOpacity: before.opacity, beforeZ: before.zIndex, beforeContent: before.content,
      transform: cs.transform,
      cardBg: cs.backgroundColor,
      isolation: cs.isolation,
    };
  });
  console.log(JSON.stringify(info, null, 2));
  await browser.close();
})();
