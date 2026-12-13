const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto("http://127.0.0.1:6006/", { waitUntil: "networkidle" });
  await page.waitForTimeout(1200);
  const info = await page.evaluate(() => {
    const el = document.querySelector(".console-content");
    return {
      chrome: navigator.userAgent.match(/Chrome\/(\d+)/)?.[1],
      onElementProto: typeof Element.prototype.startViewTransition,
      onElementInstance: typeof el.startViewTransition,
      onDocument: typeof document.startViewTransition,
      // does the element-scoped variant require a view-transition-name?
      existingName: getComputedStyle(el).viewTransitionName,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      overflow: getComputedStyle(el).overflowY,
    };
  });
  console.log(JSON.stringify(info, null, 1));
  await browser.close();
})();
