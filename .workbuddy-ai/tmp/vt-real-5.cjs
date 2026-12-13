const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const OUT = "D:/My_workspace/A2E/.workbuddy-ai/screenshots/motion/vt-real";
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });

  // ── 1. normal sequential navigation ──
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, recordVideo: { dir: path.join(OUT, "v1"), size: { width: 1440, height: 900 } } });
    const page = await ctx.newPage();
    const errors = [];
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text().slice(0, 120)); });
    page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
    await page.goto("http://127.0.0.1:6006/", { waitUntil: "networkidle" });
    await page.waitForTimeout(1800);
    for (const label of ["评测任务", "实验管理", "执行轨迹", "评估分析", "测试集管理", "首页"]) {
      await page.click(`.console-sidebar nav button:has-text("${label}")`);
      await page.waitForTimeout(700);
    }
    await ctx.close();
    console.log("v1 errors:", errors.length ? errors.slice(0, 3) : "none");
  }

  // ── 2. rapid switching (4 clicks inside 260ms) ──
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, recordVideo: { dir: path.join(OUT, "v2"), size: { width: 1440, height: 900 } } });
    const page = await ctx.newPage();
    const errors = [];
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text().slice(0, 120)); });
    page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
    await page.goto("http://127.0.0.1:6006/", { waitUntil: "networkidle" });
    await page.waitForTimeout(1800);
    for (const label of ["实验管理", "执行轨迹", "评估分析", "首页"]) {
      await page.click(`.console-sidebar nav button:has-text("${label}")`);
      await page.waitForTimeout(60);
    }
    await page.waitForTimeout(1200);
    const final = await page.evaluate(() => ({
      url: location.search,
      h1: document.querySelector(".console-content h1")?.textContent?.slice(0, 16),
      aria: [...document.querySelectorAll(".console-nav button")].findIndex((b) => b.getAttribute("aria-current") === "page"),
    }));
    console.log("rapid final:", JSON.stringify(final), "errors:", errors.length ? errors.slice(0, 3) : "none");
    await ctx.close();
  }

  await browser.close();
  for (const d of ["v1", "v2"]) {
    const dir = path.join(OUT, d);
    const f = fs.readdirSync(dir).find((x) => x.endsWith(".webm"));
    fs.renameSync(path.join(dir, f), path.join(OUT, `${d === "v1" ? "normal" : "rapid"}.webm`));
    fs.rmSync(dir, { recursive: true, force: true });
  }
  console.log("saved");
})();
