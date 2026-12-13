const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto("http://127.0.0.1:6006/", { waitUntil: "networkidle" });
  await page.waitForTimeout(2400);
  const out = await page.evaluate(async () => {
    const nav = [...document.querySelectorAll(".console-nav button")];
    const labels = ["首页", "评测任务", "实验管理", "执行轨迹", "评估分析", "测试集管理"];
    const seq = [5, 0, 5, 0, 5, 0];
    const rows = [];
    for (const i of seq) {
      const frames = [];
      let last = performance.now(), on = true;
      const t = (now) => { frames.push(now - last); last = now; if (on) requestAnimationFrame(t); };
      requestAnimationFrame(t);
      await new Promise((r) => setTimeout(r, 50));
      nav[i].click();
      await new Promise((r) => setTimeout(r, 700));
      on = false;
      rows.push({ to: labels[i], worst: Math.round(Math.max(...frames.slice(1))) });
    }
    return rows;
  });
  console.log(JSON.stringify(out));
  console.log("cores:", await page.evaluate(() => navigator.hardwareConcurrency));
  await browser.close();
})();
