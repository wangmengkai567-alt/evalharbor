const { chromium } = require("playwright");
const variants = [
  ["base", ""],
  ["noshadow", ".hero-orb-sphere{box-shadow:none!important}"],
  ["nobg", ".hero-orb-sphere{background:none!important}"],
  ["nofilter", ".hero-orb-sphere::before,.hero-orb-sphere::after{filter:none!important}"],
  ["nohalo", ".hero-orb-halo{display:none!important}"],
  ["nobreathe", ".hero-orb-sphere{animation:none!important}"],
];
(async () => {
  const browser = await chromium.launch();
  for (const [name, css] of variants) {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2 });
    await page.goto("http://localhost:5173/", { waitUntil: "networkidle" });
    await page.waitForTimeout(900);
    if (css) await page.addStyleTag({ content: css });
    await page.waitForTimeout(300);
    const box = await page.evaluate(() => { const r = document.querySelector(".hero-orb").getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; });
    const clip = { x: box.x + box.width * 0.28, y: box.y, width: box.width * 0.42, height: box.height };
    await page.screenshot({ path: `D:/My_workspace/A2E/.workbuddy-ai/screenshots/motion/p5-${name}.png`, clip });
    await page.close();
  }
  await browser.close();
  console.log("ok");
})();
