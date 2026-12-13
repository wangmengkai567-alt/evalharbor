const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto("http://127.0.0.1:6006/", { waitUntil: "networkidle" });
  await page.waitForTimeout(1500);
  await page.addStyleTag({ content: `
    .console-content { view-transition-name: app-content; }
    ::view-transition { display: none !important; }
  `});
  await page.evaluate(() => {
    const content = document.querySelector(".console-content");
    document.startViewTransition(() => {
      content.innerHTML = '<div style="height:100%;background:#cfe8ff;display:grid;place-items:center;font-size:28px">NEW PAGE</div>';
    });
  });
  await page.waitForTimeout(180);
  await page.screenshot({ path: "D:/My_workspace/A2E/.workbuddy-ai/screenshots/motion/vt-probe-hidden-overlay.png" });
  const s = await page.evaluate(() => {
    const root = document.documentElement;
    return {
      rootVisibility: getComputedStyle(root).visibility,
      bodyVisibility: getComputedStyle(document.body).visibility,
      active: typeof document.getAnimations === "function" ? document.getAnimations().length : -1,
    };
  });
  console.log(JSON.stringify(s));
  await browser.close();
})();
