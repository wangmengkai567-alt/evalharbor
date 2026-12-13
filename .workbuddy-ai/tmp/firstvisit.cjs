const { chromium } = require("playwright");

const PAGES = [
  ["评测任务", 1],
  ["实验管理", 2],
  ["执行轨迹", 3],
  ["评估分析", 4],
  ["测试集管理", 5],
];

(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto("http://127.0.0.1:6006/", { waitUntil: "networkidle" });
  await page.waitForTimeout(2400);

  const measure = async (label) => {
    const frames = [];
    await page.evaluate(() => { window.__f = []; let l = performance.now(); const t = (n) => { window.__f.push(n - l); l = n; if (window.__f.length < 300) requestAnimationFrame(t); }; requestAnimationFrame(t); });
    await page.click(`.console-sidebar nav button:has-text("${label}")`);
    await page.waitForTimeout(800);
    const f = await page.evaluate(() => window.__f.slice(1));
    return Math.round(Math.max(...f));
  };

  const out = [];
  for (const [label] of PAGES) {
    const first = await measure(label);
    await page.click('.console-sidebar nav button:has-text("首页")');
    await page.waitForTimeout(700);
    const second = await measure(label);
    await page.click('.console-sidebar nav button:has-text("首页")');
    await page.waitForTimeout(700);
    const third = await measure(label);
    await page.click('.console-sidebar nav button:has-text("首页")');
    await page.waitForTimeout(700);
    out.push({ page: label, first, second, third });
  }
  console.log(JSON.stringify(out));

  // can the sidebar still be clicked while a transition is running?
  const clickable = await page.evaluate(async () => {
    const nav = [...document.querySelectorAll(".console-nav button")];
    nav[1].click();
    await new Promise((r) => setTimeout(r, 90));   // mid-transition
    const mid = document.querySelector(".console-content");
    const rect = nav[3].getBoundingClientRect();
    const el = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    const hit = el?.closest(".console-nav button");
    nav[3].click();
    await new Promise((r) => setTimeout(r, 600));
    return { hitNavDuringTransition: !!hit, url: location.search };
  });
  console.log("sidebar clickable mid-transition:", JSON.stringify(clickable));
  await browser.close();
})();
