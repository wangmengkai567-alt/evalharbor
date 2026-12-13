const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
const OUT = "D:/My_workspace/A2E/.workbuddy-ai/screenshots/motion/vt-real";

(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") errors.push(`${m.type()}: ${m.text().slice(0, 140)}`); });
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  page.on("requestfailed", (r) => errors.push("requestfailed: " + r.url().slice(0, 100)));

  await page.goto("http://127.0.0.1:6006/", { waitUntil: "networkidle" });
  await page.waitForTimeout(1800);
  const labels = ["评测任务", "实验管理", "执行轨迹", "评估分析", "测试集管理", "首页"];
  for (const label of labels) {
    await page.click(`.console-sidebar nav button:has-text("${label}")`);
    await page.waitForTimeout(650);
    const state = await page.evaluate(() => ({
      url: location.search,
      enter: document.querySelector(".console-content").className.includes("page-enter"),
      h1: document.querySelector(".console-content h1")?.textContent?.slice(0, 14),
    }));
    console.log(label.padEnd(6), JSON.stringify(state));
  }
  // rapid burst then settle
  for (const label of ["实验管理", "执行轨迹", "评估分析", "首页"]) {
    await page.click(`.console-sidebar nav button:has-text("${label}")`);
    await page.waitForTimeout(55);
  }
  await page.waitForTimeout(900);
  console.log("rapid settled:", JSON.stringify(await page.evaluate(() => ({
    url: location.search,
    h1: document.querySelector(".console-content h1")?.textContent?.slice(0, 14),
    aria: [...document.querySelectorAll(".console-nav button")].findIndex((b) => b.getAttribute("aria-current") === "page"),
  }))));
  console.log("errors:", errors.length ? errors.slice(0, 6) : "none");
  await page.screenshot({ path: path.join(OUT, "after-rapid.png") });
  await browser.close();
})();
