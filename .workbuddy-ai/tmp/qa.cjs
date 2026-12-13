const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });

  // 1. reduced motion
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  const p1 = await ctx.newPage();
  const errs = [];
  p1.on("pageerror", (e) => errs.push(e.message));
  await p1.goto("http://localhost:5173/", { waitUntil: "networkidle" });
  await p1.waitForTimeout(1200);
  const rm = await p1.evaluate(() => ({
    auroraStill: !!document.querySelector(".aurora--still"),
    orbStill: !!document.querySelector(".hero-orb--still"),
    canvas: !!document.querySelector(".particle-field"),
    anim: getComputedStyle(document.querySelector(".aurora__blob")).animationName,
    heroAnim: getComputedStyle(document.querySelector(".hero-orb-sphere")).animationName,
  }));
  console.log("reduced-motion", JSON.stringify(rm), "errors:", errs.length ? errs : "none");
  await p1.screenshot({ path: "D:/My_workspace/A2E/.workbuddy-ai/screenshots/motion/reduced-motion.png" });
  await ctx.close();

  // 2. dialog
  const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const p2 = await ctx2.newPage();
  await p2.goto("http://localhost:5173/", { waitUntil: "networkidle" });
  await p2.waitForTimeout(1200);
  await p2.click(".console-search-trigger");
  await p2.waitForTimeout(500);
  await p2.screenshot({ path: "D:/My_workspace/A2E/.workbuddy-ai/screenshots/motion/dialog.png" });
  await ctx2.close();

  // 3. narrow viewport
  const ctx3 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const p3 = await ctx3.newPage();
  await p3.goto("http://localhost:5173/", { waitUntil: "networkidle" });
  await p3.waitForTimeout(1500);
  const overflow = await p3.evaluate(() => {
    const de = document.documentElement;
    return { scrollW: de.scrollWidth, clientW: de.clientWidth, docH: de.scrollHeight, clientH: de.clientHeight };
  });
  console.log("1280x800", JSON.stringify(overflow));
  await p3.screenshot({ path: "D:/My_workspace/A2E/.workbuddy-ai/screenshots/motion/home-1280.png" });
  await ctx3.close();

  await browser.close();
})();
