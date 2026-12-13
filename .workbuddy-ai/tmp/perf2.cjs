const { chromium } = require("playwright");
(async () => {
  const b = await chromium.launch({ args: ["--use-angle=d3d11"] });
  const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  const measure = async (label, ms = 3000) => {
    const r = await p.evaluate(async (ms) => {
      const frames = [];
      let last = performance.now();
      const start = last;
      await new Promise((res) => {
        const tick = (now) => { frames.push(now - last); last = now;
          if (now - start > ms) res(); else requestAnimationFrame(tick); };
        requestAnimationFrame(tick);
      });
      const f = frames.slice(1).sort((a, b) => a - b);
      const avg = f.reduce((a, b) => a + b, 0) / f.length;
      return { fps: +(1000 / avg).toFixed(1), p50: +f[Math.floor(f.length * 0.5)].toFixed(1), p95: +f[Math.floor(f.length * 0.95)].toFixed(1), max: +f[f.length - 1].toFixed(1) };
    }, ms);
    console.log(label.padEnd(18), JSON.stringify(r));
  };
  const go = async (qs) => { await p.goto("http://127.0.0.1:5173/" + qs, { waitUntil: "networkidle" }); await p.waitForTimeout(1800); };

  await go("");
  await measure("home-idle");
  await p.mouse.move(700, 500); await p.mouse.move(900, 520);
  await measure("home-hover");
  await go("?view=tasks"); await measure("tasks");
  await go("?view=experiments"); await measure("experiments");
  await go("?view=trace"); await measure("trace");
  await go("?view=evaluation"); await measure("evaluation");
  await go("?view=datasets"); await measure("datasets");
  const info = await p.evaluate(() => ({ blurred: document.querySelectorAll(".dashboard-card,.card,.dataset-card").length }));
  console.log("cards on datasets:", info.blurred);
  await b.close();
})();
