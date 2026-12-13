const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2 });
  await page.goto("http://localhost:5173/", { waitUntil: "networkidle" });
  await page.waitForTimeout(1200);
  const box = await page.evaluate(() => { const r = document.querySelector(".hero-orb").getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; });
  const clip = { x: box.x + box.width * 0.3, y: box.y, width: box.width * 0.5, height: box.height };

  // sample a horizontal line across the suspected box edge
  const sample = await page.evaluate(() => {
    const el = document.querySelector(".hero-orb-sphere");
    const r = el.getBoundingClientRect();
    return { sphere: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } };
  });
  console.log(JSON.stringify(sample));

  const variants = [
    ["nohalo", ".hero-orb-halo{display:none!important}"],
    ["nosphere", ".hero-orb-sphere{display:none!important}"],
    ["nobefore", ".hero-orb-sphere::before,.hero-orb-sphere::after{display:none!important}"],
    ["nomask", ".hero-orb{mask-image:none!important;-webkit-mask-image:none!important}"],
    ["noperspective", ".hero-orb-stage{perspective:none!important}"],
  ];
  for (const [name, css] of variants) {
    await page.addStyleTag({ content: css });
    await page.waitForTimeout(250);
    await page.screenshot({ path: `D:/My_workspace/A2E/.workbuddy-ai/screenshots/motion/p3-${name}.png`, clip });
  }
  await browser.close();
})();
