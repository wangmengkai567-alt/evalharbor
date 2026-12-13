const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const OUT = "D:/My_workspace/A2E/.workbuddy-ai/screenshots/fix/compare";
const BEFORE = "D:/My_workspace/A2E/.workbuddy-ai/screenshots/fix/before";
const AFTER = "D:/My_workspace/A2E/.workbuddy-ai/screenshots/fix/after";
fs.mkdirSync(OUT, { recursive: true });

const PAGES = [
  ["home", "首页"],
  ["tasks", "评测任务"],
  ["experiments", "实验管理"],
  ["trace", "执行轨迹"],
  ["evaluation", "评估分析"],
];

const NOTES = {
  home: "右侧星球换成六边形玻璃晶体 + 三条轨道环 + 轨道节点；下方数据模块保持工作台密度",
  tasks: "去掉 1520px 宽度上限，铺满内容区；列表升级为带表头的管理表格（分类 / 难度 / 年份 / 运行能力 / 实验数）",
  experiments: "列表升级为带表头的管理表格，卡片撑满视口高度，消除下半屏空白",
  trace: "轨迹树从 960px 硬上限放宽到铺满（1616px），核心内容区充分展开",
  evaluation: "评估内容从 1200px 放宽到 1616px，鱼骨图与评估明细不再被压缩",
};

const b64 = (p) => "data:image/png;base64," + fs.readFileSync(p).toString("base64");

const html = `<!doctype html><meta charset="utf-8">
<style>
  * { box-sizing: border-box; }
  body { margin:0; font-family: "Microsoft YaHei","PingFang SC",system-ui,sans-serif; background:#eef1f7; color:#182230; }
  .sheet { width:1680px; margin:0 auto; padding:36px 40px 48px; }
  h1 { margin:0 0 6px; font-size:28px; font-weight:600; }
  .sub { margin:0 0 28px; color:#667085; font-size:14px; }
  .row { margin-bottom:34px; background:#fff; border-radius:16px; padding:22px 24px 26px; box-shadow:0 1px 2px rgba(16,24,40,.04),0 8px 24px rgba(51,69,119,.05); }
  .row h2 { margin:0 0 4px; font-size:19px; font-weight:600; }
  .row .note { margin:0 0 16px; color:#667085; font-size:13px; }
  .pair { display:grid; grid-template-columns:1fr 1fr; gap:18px; }
  .col figcaption { font-size:13px; font-weight:600; margin-bottom:8px; display:flex; align-items:center; gap:8px; }
  .tag { display:inline-block; padding:2px 9px; border-radius:999px; font-size:12px; font-weight:600; }
  .tag.b { background:#f2f4f7; color:#475467; }
  .tag.a { background:#e7f6f0; color:#17634c; }
  .col img { width:100%; display:block; border-radius:10px; border:1px solid #e3e8f2; }
  figure { margin:0; }
</style>
<div class="sheet">
  <h1>智能体评测平台 · 修复性迭代前后对比</h1>
  <p class="sub">1920×1080 · 同一页面、同一分辨率，仅本轮修复项发生变化</p>
  ${PAGES.map(([key, label]) => `
  <div class="row">
    <h2>${label}</h2>
    <p class="note">${NOTES[key]}</p>
    <div class="pair">
      <figure class="col"><figcaption><span class="tag b">修复前</span></figcaption><img src="${b64(path.join(BEFORE, key + "-1920.png"))}"></figure>
      <figure class="col"><figcaption><span class="tag a">修复后</span></figcaption><img src="${b64(path.join(AFTER, key + "-1920.png"))}"></figure>
    </div>
  </div>`).join("\n")}
</div>`;

fs.writeFileSync(path.join(OUT, "compare.html"), html);

(async () => {
  const b = await chromium.launch({ args: ["--use-angle=d3d11"] });
  const p = await b.newPage({ viewport: { width: 1680, height: 1200 }, deviceScaleFactor: 1 });
  await p.goto("file:///" + path.join(OUT, "compare.html").replace(/\\/g, "/"));
  await p.waitForTimeout(1200);
  await p.screenshot({ path: path.join(OUT, "compare-all.png"), fullPage: true });
  await b.close();
  console.log("saved compare-all.png");
})();
