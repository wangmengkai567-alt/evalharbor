const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto("http://127.0.0.1:6006/", { waitUntil: "networkidle" });
  await page.waitForTimeout(1500);
  await page.addStyleTag({ content: `
    .console-content { view-transition-name: app-content; }
    ::view-transition-group(root) { opacity: 0 !important; animation: none !important; }
    ::view-transition-old(root), ::view-transition-new(root) { opacity: 0 !important; animation: none !important; }
    ::view-transition-old(app-content) { animation: 3000ms linear both vtOut; }
    ::view-transition-new(app-content) { animation: 3000ms linear both vtIn; }
    @keyframes vtOut { to { opacity: 0; } }
    @keyframes vtIn { from { opacity: 0; } }
  `});
  await page.evaluate(() => {
    const c = document.querySelector(".console-content");
    window.__t = document.startViewTransition(() => {
      c.innerHTML = '<div style="height:100%;background:#ffd9d9;display:grid;place-items:center;font-size:30px">NEW</div>';
    });
  });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: "D:/My_workspace/A2E/.workbuddy-ai/screenshots/motion/vt-probe-1500ms.png" });
  const px = await page.evaluate(() => {
    const sb = document.querySelector(".console-sidebar");
    const r = sb.getBoundingClientRect();
    return { sbW: r.width, sbH: r.height };
  });
  console.log(JSON.stringify(px));
  await browser.close();
})();
