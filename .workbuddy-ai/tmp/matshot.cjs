const { chromium } = require("playwright");
const path = require("path"); const fs = require("fs");
const OUT = "D:/My_workspace/A2E/.workbuddy-ai/screenshots/fix/material";
fs.mkdirSync(OUT, { recursive: true });
(async () => {
  const b = await chromium.launch({ args: ["--use-angle=d3d11"] });
  const ctx = await b.newContext({ viewport:{width:1920,height:1080}, deviceScaleFactor:2 });
  const p = await ctx.newPage();
  await p.goto("http://127.0.0.1:5173/", { waitUntil:"networkidle" });
  await p.waitForTimeout(2200);
  await p.locator(".console-header").screenshot({ path: path.join(OUT, "header-search.png") });
  await p.locator(".dashboard-hero").screenshot({ path: path.join(OUT, "hero-chips.png") });
  await p.locator(".dashboard-stats").screenshot({ path: path.join(OUT, "stat-cards.png") });
  // search dialog = L2 modal
  await p.keyboard.press("Control+k");
  await p.waitForTimeout(600);
  await p.screenshot({ path: path.join(OUT, "dialog.png"), clip:{x:600,y:80,width:720,height:460} });
  await b.close();
})();
