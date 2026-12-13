const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto("http://127.0.0.1:6006/", { waitUntil: "networkidle" });
  await page.waitForTimeout(1500);

  await page.addStyleTag({ content: `
    .console-content { view-transition-name: app-content; }
    ::view-transition-group(root),
    ::view-transition-old(root),
    ::view-transition-new(root) { animation: none !important; opacity: 0 !important; }
    ::view-transition-group(app-content) { animation-duration: 260ms; }
    ::view-transition-old(app-content) { animation: 260ms ease-out both vtOut; }
    ::view-transition-new(app-content) { animation: 260ms ease-out both vtIn; }
    @keyframes vtOut { to { opacity: 0; } }
    @keyframes vtIn { from { opacity: 0; transform: translateY(8px); } }
  `});

  await page.evaluate(() => {
    const content = document.querySelector(".console-content");
    window.__vt = document.startViewTransition(() => {
      content.innerHTML = '<div style="height:100%;background:#cfe8ff;display:grid;place-items:center;font-size:28px;color:#223">NEW PAGE SNAPSHOT</div>';
    });
  });
  await page.waitForTimeout(120);
  await page.screenshot({ path: "D:/My_workspace/A2E/.workbuddy-ai/screenshots/motion/vt-probe-120ms.png" });
  await page.waitForTimeout(400);
  await page.screenshot({ path: "D:/My_workspace/A2E/.workbuddy-ai/screenshots/motion/vt-probe-done.png" });
  const state = await page.evaluate(() => ({
    hasPseudo: !!document.querySelector("::view-transition"),
    sidebarVisible: getComputedStyle(document.querySelector(".console-sidebar")).opacity,
    contentText: document.querySelector(".console-content").textContent.slice(0, 40),
  }));
  console.log(JSON.stringify(state));
  await browser.close();
})();
