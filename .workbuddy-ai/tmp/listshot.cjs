const { chromium } = require("playwright");
const path = require("path"); const fs = require("fs");
const OUT = "D:/My_workspace/A2E/.workbuddy-ai/screenshots/fix/density";
fs.mkdirSync(OUT, { recursive: true });
(async () => {
  const b = await chromium.launch({ args: ["--use-angle=d3d11"] });
  const ctx = await b.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  const errs = [];
  p.on("pageerror", e => errs.push(e.message));
  p.on("console", m => { if (m.type()==="error") errs.push(m.text()); });
  for (const [n,q] of [["tasks","?view=tasks"],["experiments","?view=experiments"]]) {
    await p.goto("http://127.0.0.1:5173/"+q, { waitUntil: "networkidle" });
    await p.waitForTimeout(1800);
    await p.screenshot({ path: path.join(OUT, n+"-1920.png") });
  }
  // also "all benchmarks" filter to see a full table
  await p.goto("http://127.0.0.1:5173/?view=tasks", { waitUntil: "networkidle" });
  await p.waitForTimeout(1500);
  await p.evaluate(() => document.querySelectorAll(".catalog-filters button")[2].click());
  await p.waitForTimeout(800);
  await p.screenshot({ path: path.join(OUT, "tasks-all-1920.png") });
  console.log("errors:", errs.length ? errs.join("\n") : "none");
  await b.close();
})();
