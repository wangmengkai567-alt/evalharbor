const { chromium } = require("playwright");
(async () => {
  const b = await chromium.launch({ args: ["--use-angle=d3d11"] });
  const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  await p.goto("http://127.0.0.1:5173/", { waitUntil: "networkidle" });
  await p.waitForTimeout(2000);
  const r = await p.evaluate(() => {
    const g = document.querySelector(".nav-glider");
    const cur = document.querySelector('.console-nav button[aria-current]');
    const gb = g.getBoundingClientRect();
    const cb = cur.getBoundingClientRect();
    const cs = getComputedStyle(g);
    const bs = getComputedStyle(cur);
    return {
      glider: { w: Math.round(gb.width), h: Math.round(gb.height), t: Math.round(gb.top), l: Math.round(gb.left), z: cs.zIndex, pos: cs.position, transform: g.style.transform, backdrop: cs.backdropFilter, bg: cs.backgroundImage.slice(0, 80) },
      activeBtn: { w: Math.round(cb.width), h: Math.round(cb.height), t: Math.round(cb.top), bg: bs.backgroundColor, bgImg: bs.backgroundImage.slice(0,60), z: bs.zIndex, pos: bs.position, color: bs.color },
    };
  });
  console.log(JSON.stringify(r, null, 2));
  await b.close();
})();
