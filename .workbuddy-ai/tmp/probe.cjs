const { chromium } = require("playwright");

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2 });
  await page.goto("http://localhost:5173/", { waitUntil: "networkidle" });
  await page.waitForTimeout(1500);

  const box = await page.evaluate(() => {
    const el = document.querySelector(".hero-orb");
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  });
  const clip = { x: box.x + box.width * 0.3, y: box.y, width: box.width * 0.5, height: box.height };

  const variants = [
    ["all", ""],
    ["noring", ".hero-ring{display:none}"],
    ["nocanvas", ".particle-field{display:none}"],
    ["nohalo", ".hero-orb-halo{display:none}"],
    ["nospec", ".hero-orb-sphere::before,.hero-orb-sphere::after{display:none}"],
  ];
  for (const [name, css] of variants) {
    await page.evaluate((css) => {
      const id = "probe-style";
      let el = document.getElementById(id);
      if (!el) { el = document.createElement("style"); el.id = id; document.head.appendChild(el); }
      el.textContent = css;
    }, css);
    await page.waitForTimeout(300);
    await page.screenshot({ path: `D:/My_workspace/A2E/.workbuddy-ai/screenshots/motion/probe-${name}.png`, clip });
  }
  await browser.close();
  console.log("ok");
})();
