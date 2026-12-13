const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto("http://127.0.0.1:6006/", { waitUntil: "networkidle" });
  await page.waitForTimeout(1500);

  // default root behaviour, only content named
  await page.addStyleTag({ content: `
    .console-content { view-transition-name: app-content; }
    ::view-transition-old(app-content) { animation: 400ms linear both vtOut; }
    ::view-transition-new(app-content) { animation: 400ms linear both vtIn; }
    @keyframes vtOut { to { opacity: 0; } }
    @keyframes vtIn { from { opacity: 0; } }
  `});

  await page.evaluate(() => {
    const content = document.querySelector(".console-content");
    document.startViewTransition(() => {
      content.innerHTML = '<div style="height:100%;background:#cfe8ff;display:grid;place-items:center;font-size:28px;color:#223">NEW PAGE</div>';
    });
  });
  await page.waitForTimeout(200);
  await page.screenshot({ path: "D:/My_workspace/A2E/.workbuddy-ai/screenshots/motion/vt-probe-default-root.png" });
  const live = await page.evaluate(() => {
    const sb = document.querySelector(".console-sidebar");
    const cs = getComputedStyle(sb);
    return { sbOpacity: cs.opacity, sbDisplay: cs.display, sbRect: sb.getBoundingClientRect().width };
  });
  console.log(JSON.stringify(live));
  await browser.close();
})();
