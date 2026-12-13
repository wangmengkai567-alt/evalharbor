const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
  for (const mode of ["vt", "fallback"]) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    if (mode === "fallback") await page.addInitScript(() => { delete Element.prototype.startViewTransition; });
    await page.goto("http://127.0.0.1:6006/", { waitUntil: "networkidle" });
    await page.waitForTimeout(2200);
    const r = await page.evaluate(async () => {
      const nav = [...document.querySelectorAll(".console-nav button")];
      nav[1].click(); await new Promise((r) => setTimeout(r, 600)); nav[0].click(); await new Promise((r) => setTimeout(r, 800));
      const labels = ["评测任务", "实验管理", "执行轨迹", "评估分析", "测试集管理", "首页"];
      const out = [];
      for (const i of [3, 5, 2, 0]) {
        const frames = [];
        let last = performance.now(), on = true;
        const tick = (now) => { frames.push(now - last); last = now; if (on) requestAnimationFrame(tick); };
        requestAnimationFrame(tick);
        await new Promise((r) => setTimeout(r, 60));
        nav[i].click();
        await new Promise((r) => setTimeout(r, 700));
        on = false;
        out.push({ to: labels[i], worst: +Math.max(...frames.slice(1)).toFixed(1) });
      }
      return out;
    });
    console.log(mode.padEnd(9), JSON.stringify(r));
    await ctx.close();
  }
  await browser.close();
})();
