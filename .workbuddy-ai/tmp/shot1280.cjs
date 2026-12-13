const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
  for (const [w, h] of [[1280, 800], [1366, 768]]) {
    const page = await browser.newPage({ viewport: { width: w, height: h } });
    await page.goto("http://127.0.0.1:6006/", { waitUntil: "networkidle" });
    await page.waitForTimeout(1800);
    await page.screenshot({ path: `D:/My_workspace/A2E/.workbuddy-ai/screenshots/motion/final/home-${w}x${h}.png` });
    const clip = await page.evaluate(() => {
      const mods = [...document.querySelectorAll(".dashboard-module")];
      return mods.map((m) => ({ t: m.textContent.slice(0, 12), sh: m.scrollHeight, ch: m.clientHeight, clipped: m.scrollHeight > m.clientHeight + 1 }));
    });
    console.log(w + "x" + h, JSON.stringify(clip));
    await page.close();
  }
  await browser.close();
})();
