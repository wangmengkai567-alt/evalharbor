const { chromium } = require("playwright");
const path = require("path");
const fs = require("fs");
const OUT = "D:/My_workspace/A2E/.workbuddy-ai/screenshots/fix/nav";
fs.mkdirSync(OUT, { recursive: true });
(async () => {
  const b = await chromium.launch({ args: ["--use-angle=d3d11"] });
  const ctx = await b.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 3 });
  const p = await ctx.newPage();
  await p.goto("http://127.0.0.1:5173/", { waitUntil: "networkidle" });
  await p.waitForTimeout(2200);
  const side = p.locator(".console-sidebar");
  await side.screenshot({ path: path.join(OUT, "sidebar-home.png") });
  await p.evaluate(() => document.querySelectorAll(".console-nav button")[3].click());
  await p.waitForTimeout(1400);
  await side.screenshot({ path: path.join(OUT, "sidebar-trace.png") });
  // hover state on a non-active item
  const btn = p.locator(".console-nav button").nth(1);
  await btn.hover();
  await p.waitForTimeout(500);
  await side.screenshot({ path: path.join(OUT, "sidebar-hover.png") });
  await b.close();
})();
