const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2 });
  await page.goto("http://localhost:5173/", { waitUntil: "networkidle" });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: "D:/My_workspace/A2E/.workbuddy-ai/screenshots/motion/sidebar.png", clip: { x: 0, y: 0, width: 230, height: 400 } });
  // hover a nav item
  await page.hover(".console-sidebar nav button:nth-of-type(3)");
  await page.waitForTimeout(220);
  await page.screenshot({ path: "D:/My_workspace/A2E/.workbuddy-ai/screenshots/motion/sidebar-hover.png", clip: { x: 0, y: 0, width: 230, height: 400 } });
  await browser.close();
  console.log("ok");
})();
