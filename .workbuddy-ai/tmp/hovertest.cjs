const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  await page.goto("http://localhost:5173/", { waitUntil: "networkidle" });
  await page.waitForTimeout(1200);
  const card = await page.$(".dashboard-stat");
  const box = await card.boundingBox();
  await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.35);
  await page.waitForTimeout(400);
  const sample = async (label) => {
    const buf = await page.screenshot({ clip: { x: box.x + box.width * 0.7, y: box.y + 10, width: 4, height: 4 } });
    console.log(label, buf.length);
  };
  await sample("base");
  await page.addStyleTag({ content: ".dashboard-stat.spotlight::after{background:rgba(255,0,0,.9)!important}" });
  await page.waitForTimeout(300);
  await page.screenshot({ path: "D:/My_workspace/A2E/.workbuddy-ai/screenshots/motion/spot-red.png", clip: { x: box.x - 8, y: box.y - 8, width: box.width + 16, height: box.height + 16 } });
  await page.addStyleTag({ content: ".dashboard-stat.spotlight::before{background:rgba(0,255,0,.9)!important;opacity:1!important}" });
  await page.waitForTimeout(300);
  await page.screenshot({ path: "D:/My_workspace/A2E/.workbuddy-ai/screenshots/motion/spot-green.png", clip: { x: box.x - 8, y: box.y - 8, width: box.width + 16, height: box.height + 16 } });
  await browser.close();
})();
