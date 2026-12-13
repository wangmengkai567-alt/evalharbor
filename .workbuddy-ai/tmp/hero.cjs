const { chromium } = require("playwright");
const path = require("path");
const fs = require("fs");

const OUT = "D:/My_workspace/A2E/.workbuddy-ai/screenshots/fix/hero";
fs.mkdirSync(OUT, { recursive: true });

(async () => {
  const browser = await chromium.launch({ args: ["--use-angle=d3d11"] });
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto("http://127.0.0.1:5173/", { waitUntil: "networkidle" });
  await page.waitForTimeout(2500);
  const hero = page.locator(".dashboard-hero");
  await hero.screenshot({ path: path.join(OUT, "hero-1920@2x.png") });
  const ap = page.locator(".hero-apparatus");
  await ap.screenshot({ path: path.join(OUT, "apparatus.png") });
  console.log("errors:", errors.length ? errors.join("\n") : "none");
  await browser.close();
})();
