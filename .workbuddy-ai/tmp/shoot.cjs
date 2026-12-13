const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const BASE = "http://localhost:5173/";
const OUT = "D:/My_workspace/A2E/.workbuddy-ai/screenshots/motion";
const PAGES = [
  ["home", ""],
  ["tasks", "?workspace=1&view=tasks"],
  ["experiments", "?workspace=1&view=experiments"],
  ["trace", "?workspace=1&view=trace"],
  ["evaluation", "?workspace=1&view=evaluation"],
  ["datasets", "?workspace=1&view=datasets"],
];
const SIZES = [
  [1920, 1080],
  [1440, 900],
];

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const errors = [];
  for (const [w, h] of SIZES) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    page.on("console", (m) => { if (m.type() === "error") errors.push(`[${w}] ${m.text()}`); });
    page.on("pageerror", (e) => errors.push(`[${w}] pageerror: ${e.message}`));
    for (const [name, qs] of PAGES) {
      await page.goto(BASE + qs, { waitUntil: "networkidle" });
      await page.waitForTimeout(1600);
      await page.screenshot({ path: path.join(OUT, `${name}-${w}.png`), fullPage: false });
    }
    await ctx.close();
  }
  await browser.close();
  console.log("errors:", errors.length ? errors.join("\n") : "none");
})();
