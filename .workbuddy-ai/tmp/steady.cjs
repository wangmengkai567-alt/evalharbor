const { chromium } = require("playwright");
const PAGES = [
  ["首页", ""],
  ["评测任务", "?workspace=1&view=tasks"],
  ["实验管理", "?workspace=1&view=experiments"],
  ["执行轨迹", "?workspace=1&view=trace"],
  ["评估分析", "?workspace=1&view=evaluation"],
  ["测试集管理", "?workspace=1&view=datasets"],
];
(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
  for (const [name, qs] of PAGES) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto("http://127.0.0.1:6006/" + qs, { waitUntil: "networkidle" });
    await page.waitForTimeout(2600);
    const r = await page.evaluate(async () => {
      const f = []; let last = performance.now(); const start = last;
      await new Promise((res) => { const t = (now) => { f.push(now - last); last = now; if (now - start > 3000) res(); else requestAnimationFrame(t); }; requestAnimationFrame(t); });
      const s = f.slice(1).sort((a, b) => a - b);
      const avg = s.reduce((a, b) => a + b, 0) / s.length;
      return { fps: +(1000 / avg).toFixed(1), p50: +s[Math.floor(s.length * 0.5)].toFixed(1), p95: +s[Math.floor(s.length * 0.95)].toFixed(1), over32: s.filter((x) => x > 32).length };
    });
    console.log(name.padEnd(6), JSON.stringify(r));
    await page.close();
  }
  await browser.close();
})();
