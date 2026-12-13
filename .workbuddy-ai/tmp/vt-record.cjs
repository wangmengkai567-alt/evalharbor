const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
const OUT = "D:/My_workspace/A2E/.workbuddy-ai/screenshots/motion/vt-real";
fs.rmSync(path.join(OUT, "v1"), { recursive: true, force: true });
fs.rmSync(path.join(OUT, "v2"), { recursive: true, force: true });

(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });

  const shoot = async (name, actions, settle) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, recordVideo: { dir: path.join(OUT, name), size: { width: 1440, height: 900 } } });
    const page = await ctx.newPage();
    await page.goto("http://127.0.0.1:6006/", { waitUntil: "networkidle" });
    await page.waitForTimeout(2000);
    for (const a of actions) {
      if (a.type === "click") await page.click(`.console-sidebar nav button:has-text("${a.label}")`);
      else if (a.type === "hover") await page.hover(".console-sidebar nav button:nth-of-type(3)");
      else if (a.type === "back") await page.goBack();
      await page.waitForTimeout(a.wait);
    }
    await page.waitForTimeout(settle);
    await ctx.close();
  };

  await shoot("v1", [
    { type: "click", label: "评测任务", wait: 800 },
    { type: "click", label: "实验管理", wait: 800 },
    { type: "click", label: "执行轨迹", wait: 800 },
    { type: "click", label: "评估分析", wait: 800 },
    { type: "click", label: "测试集管理", wait: 800 },
    { type: "click", label: "首页", wait: 900 },
  ], 400);

  await shoot("v2", [
    { type: "click", label: "实验管理", wait: 55 },
    { type: "click", label: "执行轨迹", wait: 55 },
    { type: "click", label: "评估分析", wait: 55 },
    { type: "click", label: "首页", wait: 55 },
    { type: "click", label: "评测任务", wait: 900 },
  ], 500);

  await browser.close();
  for (const [d, n] of [["v1", "page-switch"], ["v2", "rapid-switch"]]) {
    const dir = path.join(OUT, d);
    const f = fs.readdirSync(dir).find((x) => x.endsWith(".webm"));
    fs.renameSync(path.join(dir, f), path.join(OUT, `${n}.webm`));
    fs.rmSync(dir, { recursive: true, force: true });
  }
  console.log(fs.readdirSync(OUT).join("\n"));
})();
