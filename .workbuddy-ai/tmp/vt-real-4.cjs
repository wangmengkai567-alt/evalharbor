const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto("http://127.0.0.1:6006/", { waitUntil: "networkidle" });
  await page.waitForTimeout(1600);
  await page.addStyleTag({ content: `
    ::view-transition-group(*), ::view-transition-old(*), ::view-transition-new(*) { animation-duration: 2400ms !important; }
  `});
  await page.click('.console-sidebar nav button:has-text("评测任务")');
  await page.waitForTimeout(1100);
  await page.screenshot({ path: "D:/My_workspace/A2E/.workbuddy-ai/screenshots/motion/vt-elem/real-mid.png" });
  await page.waitForTimeout(1600);
  await page.screenshot({ path: "D:/My_workspace/A2E/.workbuddy-ai/screenshots/motion/vt-elem/real-end.png" });
  console.log("ok");
  await browser.close();
})();
