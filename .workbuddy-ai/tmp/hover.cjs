const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2 });
  await page.goto("http://localhost:5173/", { waitUntil: "networkidle" });
  await page.waitForTimeout(1600);
  const card = await page.$(".dashboard-stat");
  const box = await card.boundingBox();
  await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.35);
  await page.waitForTimeout(500);
  await page.screenshot({ path: "D:/My_workspace/A2E/.workbuddy-ai/screenshots/motion/stat-hover.png", clip: { x: box.x - 12, y: box.y - 12, width: box.width + 24, height: box.height + 24 } });

  const flow = await page.$(".dashboard-flow");
  await flow.screenshot({ path: "D:/My_workspace/A2E/.workbuddy-ai/screenshots/motion/flow.png" });
  await browser.close();
  console.log("ok");
})();
