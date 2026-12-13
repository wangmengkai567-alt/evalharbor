const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
const BASE = "http://127.0.0.1:6006/";
const OUT = "D:/My_workspace/A2E/.workbuddy-ai/screenshots/motion/final";
const PAGES = [
  ["home", ""],
  ["tasks", "?workspace=1&view=tasks"],
  ["experiments", "?workspace=1&view=experiments"],
  ["trace", "?workspace=1&view=trace"],
  ["evaluation", "?workspace=1&view=evaluation"],
  ["datasets", "?workspace=1&view=datasets"],
];
(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
  const errors = [];
  for (const [w, h] of [[1920, 1080], [1440, 900]]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h } });
    const page = await ctx.newPage();
    page.on("console", (m) => { if (m.type() === "error") errors.push(`[${w}] ${m.text()}`); });
    page.on("pageerror", (e) => errors.push(`[${w}] ${e.message}`));
    for (const [name, qs] of PAGES) {
      await page.goto(BASE + qs, { waitUntil: "networkidle" });
      await page.waitForTimeout(1800);
      await page.screenshot({ path: path.join(OUT, `${name}-${w}.png`) });
      const of = await page.evaluate(() => {
        const de = document.documentElement;
        const c = document.querySelector(".console-content");
        return { docW: de.scrollWidth - de.clientWidth, contentScroll: c ? c.scrollHeight - c.clientHeight : 0 };
      });
      if (of.docW > 1) errors.push(`[${w}] ${name} horizontal overflow ${of.docW}px`);
    }
    await ctx.close();
  }
  await browser.close();
  console.log("errors:", errors.length ? errors.join("\n") : "none");
})();
