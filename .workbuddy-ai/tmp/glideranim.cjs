const { chromium } = require("playwright");
(async () => {
  const b = await chromium.launch({ args: ["--use-angle=d3d11"] });
  const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  await p.goto("http://127.0.0.1:5173/", { waitUntil: "networkidle" });
  await p.waitForTimeout(2000);

  const sample = () => p.evaluate(() => {
    const g = document.querySelector(".nav-glider");
    const m = new DOMMatrixReadOnly(getComputedStyle(g).transform);
    return { y: +m.m42.toFixed(1), sy: +m.m22.toFixed(3), sx: +m.m11.toFixed(3) };
  });

  // click nav item 4 (trace) and sample the glider every frame for 500ms
  await p.evaluate(() => { window.__samples = []; window.__rec = true;
    const g = document.querySelector(".nav-glider");
    const tick = () => { if (!window.__rec) return;
      const m = new DOMMatrixReadOnly(getComputedStyle(g).transform);
      window.__samples.push([+(performance.now()).toFixed(0), +m.m42.toFixed(1), +m.m22.toFixed(3)]);
      requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });
  await p.evaluate(() => document.querySelectorAll(".console-nav button")[4].click());
  await p.waitForTimeout(700);
  const s = await p.evaluate(() => { window.__rec = false; return window.__samples; });
  console.log("frames:", s.length);
  console.log("y path:", s.map(x => x[1]).join(" "));
  console.log("stretch:", s.map(x => x[2]).join(" "));
  const ys = s.map(x => x[1]);
  const maxY = Math.max(...ys), finalY = ys[ys.length - 1];
  console.log("target~", finalY, "max:", maxY, "overshoot:", +(maxY - finalY).toFixed(1));
  const distinct = new Set(ys).size;
  console.log("distinct positions:", distinct, "(1 would mean it jumped)");

  // rapid clicks: glider must follow the newest target
  await p.evaluate(() => { const bs = document.querySelectorAll(".console-nav button"); bs[0].click(); });
  await p.waitForTimeout(60);
  await p.evaluate(() => { const bs = document.querySelectorAll(".console-nav button"); bs[2].click(); });
  await p.waitForTimeout(60);
  await p.evaluate(() => { const bs = document.querySelectorAll(".console-nav button"); bs[5].click(); });
  await p.waitForTimeout(900);
  const end = await sample();
  const cur = await p.evaluate(() => document.querySelector(".console-nav button[aria-current]")?.textContent);
  console.log("after rapid clicks -> glider y:", end.y, "active:", cur, "count of gliders:", await p.evaluate(() => document.querySelectorAll(".nav-glider").length));
  await b.close();
})();
