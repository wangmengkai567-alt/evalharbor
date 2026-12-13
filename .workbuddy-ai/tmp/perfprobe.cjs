const { chromium } = require("playwright");
(async () => {
  const b = await chromium.launch({ args: ["--use-angle=d3d11"] });
  const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  const measure = async (label, ms = 2500) => {
    const r = await p.evaluate(async (ms) => {
      const frames = []; let last = performance.now(); const start = last;
      await new Promise((res) => { const tick = (now) => { frames.push(now - last); last = now;
        if (now - start > ms) res(); else requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
      const f = frames.slice(1).sort((a,b)=>a-b);
      return { fps: +(1000/(f.reduce((a,b)=>a+b,0)/f.length)).toFixed(1), p95: +f[Math.floor(f.length*0.95)].toFixed(1) };
    }, ms);
    console.log(label.padEnd(34), JSON.stringify(r));
  };
  await p.goto("http://127.0.0.1:5173/", { waitUntil: "networkidle" });
  await p.waitForTimeout(2000);
  await measure("home baseline");

  const kill = async (label, css) => {
    await p.addStyleTag({ content: css });
    await p.waitForTimeout(400);
    await measure(label);
  };
  await kill("no btn backdrop", ".console-shell :is(.console-secondary,.console-primary,.console-icon-button){backdrop-filter:none!important;-webkit-backdrop-filter:none!important}");
  await kill("+ no card backdrop", ".dashboard-card,.card,.dataset-card{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}");
  await kill("+ no chip backdrop", ".dashboard-hero-links button{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}");
  await kill("+ no sidebar/search backdrop", ".console-sidebar,.console-search-trigger,.nav-glider{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}");
  await kill("+ no hero backdrop", ".dashboard-hero{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}");
  await b.close();
})();
