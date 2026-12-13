const { chromium } = require("playwright");
const fs = require("fs");
(async () => {
  const outDir = "D:/My_workspace/A2E/.workbuddy-ai/screenshots/motion/video";
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    recordVideo: { dir: outDir, size: { width: 1440, height: 900 } },
  });
  const page = await ctx.newPage();
  await page.goto("http://localhost:5173/", { waitUntil: "networkidle" });
  await page.waitForTimeout(1500);
  const nav = (label) => page.locator(`.console-sidebar nav button:has-text("${label}")`);
  const seq = ["实验管理", "执行轨迹", "评估分析", "测试集管理", "首页", "评测任务"];
  for (const label of seq) {
    await nav(label).click();
    await page.waitForTimeout(520);
  }
  // rapid clicks to test interruption
  for (const label of ["实验管理", "执行轨迹", "评估分析", "首页"]) {
    await nav(label).click();
    await page.waitForTimeout(90);
  }
  await page.waitForTimeout(900);
  await ctx.close();
  await browser.close();
  const files = fs.readdirSync(outDir);
  console.log(files.join("\n"));
})();
