const { chromium } = require("playwright");

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 3 });
  await page.goto("http://localhost:5173/", { waitUntil: "networkidle" });
  await page.waitForTimeout(2200);
  const box = await page.evaluate(() => {
    const el = document.querySelector(".hero-orb");
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  });
  await page.screenshot({
    path: "D:/My_workspace/A2E/.workbuddy-ai/screenshots/motion/orb-closeup.png",
    clip: { x: box.x + box.width * 0.35, y: box.y, width: box.width * 0.6, height: box.height },
  });
  await browser.close();
  console.log("ok", JSON.stringify(box));
})();
