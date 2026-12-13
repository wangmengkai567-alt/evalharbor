const { chromium } = require("playwright");
const path = require("path");
const fs = require("fs");

const OUT = "D:/My_workspace/A2E/.workbuddy-ai/screenshots/fix/video";
fs.mkdirSync(OUT, { recursive: true });

/* Record the sidebar while the nav glider travels, plus a rapid-click run.
   Both clips are captured from the real app with the real spring. */
(async () => {
  const browser = await chromium.launch({ args: ["--use-angle=d3d11"] });
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    recordVideo: { dir: OUT, size: { width: 1440, height: 900 } },
  });
  const page = await ctx.newPage();
  await page.goto("http://127.0.0.1:5173/", { waitUntil: "networkidle" });
  await page.waitForTimeout(2500);

  // clip 1: a normal single navigation, glider travels home -> trace
  await page.evaluate(() => document.querySelectorAll(".console-nav button")[3].click());
  await page.waitForTimeout(1600);

  // clip 2: several more hops so the spring is seen re-targeting
  for (const i of [1, 4, 2, 5, 0]) {
    await page.evaluate((n) => document.querySelectorAll(".console-nav button")[n].click(), i);
    await page.waitForTimeout(900);
  }

  // clip 3: rapid consecutive clicks — the glider must chase the newest target
  for (const i of [3, 1, 5]) {
    await page.evaluate((n) => document.querySelectorAll(".console-nav button")[n].click(), i);
    await page.waitForTimeout(70);
  }
  await page.waitForTimeout(1600);

  const video = page.video();
  await ctx.close();
  await browser.close();

  const file = await video.path();
  const dest = path.join(OUT, "nav-switching.webm");
  fs.copyFileSync(file, dest);
  fs.rmSync(file, { force: true });
  console.log("saved", dest);
})();
