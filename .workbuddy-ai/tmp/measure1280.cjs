const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
  for (const [w, h] of [[1280, 800], [1366, 768], [1440, 900], [1920, 1080]]) {
    const page = await browser.newPage({ viewport: { width: w, height: h } });
    await page.goto("http://127.0.0.1:6006/", { waitUntil: "networkidle" });
    await page.waitForTimeout(1600);
    const r = await page.evaluate(() => {
      const c = document.querySelector(".console-content");
      const cs = getComputedStyle(c);
      const parts = {};
      document.querySelectorAll(".dashboard > *").forEach((el) => {
        parts[el.className.split(" ")[0]] = Math.round(el.getBoundingClientRect().height);
      });
      return {
        clientH: c.clientHeight,
        scrollH: c.scrollHeight,
        overflow: c.scrollHeight - c.clientHeight,
        overflowY: cs.overflowY,
        parts,
      };
    });
    console.log(`${w}x${h}`, JSON.stringify(r));
    await page.close();
  }
  await browser.close();
})();
