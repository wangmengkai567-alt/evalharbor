const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });

  // A. no element-scoped VT at all
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    await page.addInitScript(() => { delete Element.prototype.startViewTransition; });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("http://127.0.0.1:6006/", { waitUntil: "networkidle" });
    await page.waitForTimeout(1400);
    const supported = await page.evaluate(() => typeof Element.prototype.startViewTransition);
    await page.click('.console-sidebar nav button:has-text("实验管理")');
    await page.waitForTimeout(80);
    const cls = await page.evaluate(() => document.querySelector(".console-content").className);
    const anim = await page.evaluate(() => {
      const el = document.querySelector(".console-page > *");
      return el ? getComputedStyle(el).animationName : null;
    });
    await page.waitForTimeout(600);
    console.log("fallback supported:", supported, "| class:", cls, "| child animation:", anim, "| errors:", errors.length ? errors : "none");
    await ctx.close();
  }

  // B. reduced motion
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    const page = await ctx.newPage();
    await page.goto("http://127.0.0.1:6006/", { waitUntil: "networkidle" });
    await page.waitForTimeout(1400);
    await page.click('.console-sidebar nav button:has-text("实验管理")');
    await page.waitForTimeout(120);
    const cls = await page.evaluate(() => document.querySelector(".console-content").className);
    const anim = await page.evaluate(() => {
      const el = document.querySelector(".console-page > *");
      return el ? getComputedStyle(el).animationName : null;
    });
    await page.waitForTimeout(400);
    console.log("reduced motion | class:", cls, "| child animation:", anim);
    await ctx.close();
  }

  await browser.close();
})();
