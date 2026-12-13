const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const errs = [];
  page.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
  page.on("pageerror", (e) => errs.push("pageerror: " + e.message));
  page.on("requestfailed", (r) => errs.push("failed: " + r.url()));
  await page.goto("http://127.0.0.1:6006/", { waitUntil: "networkidle" });
  await page.waitForTimeout(2200);
  await page.screenshot({ path: "D:/My_workspace/A2E/.workbuddy-ai/screenshots/motion/prod-home-1920.png" });
  const check = await page.evaluate(() => ({
    fonts: { inter: document.fonts.check('14px "Inter"'), mono: document.fonts.check('13px "JetBrains Mono"') },
    orb: !!document.querySelector(".hero-orb-sphere"),
    canvas: !!document.querySelector(".particle-field"),
    aurora: !!document.querySelector(".aurora"),
    stats: [...document.querySelectorAll(".dashboard-stat strong")].map((e) => e.textContent),
  }));
  console.log(JSON.stringify(check), "errors:", errs.length ? errs.slice(0, 5) : "none");
  await browser.close();
})();
