const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  await page.goto("http://127.0.0.1:6006/", { waitUntil: "networkidle" });
  await page.waitForTimeout(1600);
  await page.addStyleTag({ content: `
    ::view-transition-group(*), ::view-transition-old(*), ::view-transition-new(*) { animation-duration: 2400ms !important; }
  `});
  await page.evaluate(() => {
    const c = document.querySelector(".console-content");
    c.startViewTransition(() => {
      c.innerHTML = `<div style="padding:40px;font-family:inherit">
        <h1 style="font-size:26px;font-weight:600;margin:0 0 8px">实验管理</h1>
        <p style="color:#667085;font-size:14px;margin:0 0 18px">查看运行进度、执行轨迹和历史结果。</p>
        <div style="height:120px;background:#fff;border:1px solid #e3e8f2;border-radius:14px;margin-bottom:12px"></div>
        <div style="height:120px;background:#fff;border:1px solid #e3e8f2;border-radius:14px"></div>
      </div>`;
    });
  });
  await page.waitForTimeout(900);
  await page.screenshot({ path: "D:/My_workspace/A2E/.workbuddy-ai/screenshots/motion/vt-elem/mid-transition.png" });
  await browser.close();
  console.log("ok");
})();
