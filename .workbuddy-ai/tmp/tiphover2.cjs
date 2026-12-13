const { chromium } = require("playwright");
(async () => {
  const b = await chromium.launch({ args: ["--use-angle=d3d11"] });
  const p = await b.newPage({ viewport:{width:1920,height:1080} });
  await p.goto("http://127.0.0.1:5173/?view=evaluation", { waitUntil:"networkidle" });
  await p.waitForTimeout(1800);
  // hover the rightmost host specifically
  const idx = await p.evaluate(() => {
    const els = [...document.querySelectorAll(".has-metric-tooltip")];
    let best = -1, br = -1;
    els.forEach((el, i) => { const r = el.getBoundingClientRect(); if (r.right > br) { br = r.right; best = i; } });
    return best;
  });
  await p.locator(".has-metric-tooltip").nth(idx).hover();
  await p.waitForTimeout(600);
  const r = await p.evaluate(() => {
    const out = [];
    for (const t of document.querySelectorAll(".metric-tooltip")) {
      const cs = getComputedStyle(t);
      if (parseFloat(cs.opacity) < 0.5) continue;
      const b = t.getBoundingClientRect();
      out.push({ left: Math.round(b.left), right: Math.round(b.right), vw: window.innerWidth, overflows: b.right > window.innerWidth || b.left < 0 });
    }
    return out;
  });
  console.log("hovered index", idx, JSON.stringify(r));
  await b.close();
})();
