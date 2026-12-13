const { chromium } = require("playwright");
const fs = require("fs");

(async () => {
  fs.mkdirSync("D:/My_workspace/A2E/.workbuddy-ai/screenshots/motion", { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2 });
  await page.goto("http://localhost:5173/", { waitUntil: "networkidle" });
  await page.waitForTimeout(2500);
  const hero = await page.$(".dashboard-hero");
  await hero.screenshot({ path: "D:/My_workspace/A2E/.workbuddy-ai/screenshots/motion/hero-zoom.png" });
  const stats = await page.$(".dashboard-stats");
  await stats.screenshot({ path: "D:/My_workspace/A2E/.workbuddy-ai/screenshots/motion/stats-zoom.png" });
  await browser.close();
  console.log("ok");
})();
