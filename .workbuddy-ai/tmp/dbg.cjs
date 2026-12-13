const { chromium } = require("playwright");
(async () => {
  const b = await chromium.launch({ args: ["--use-angle=d3d11"] });
  const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  await p.goto("http://127.0.0.1:5173/", { waitUntil: "networkidle" });
  await p.waitForTimeout(2000);
  const r = await p.evaluate(() => {
    const out = {};
    for (const sel of [".dashboard-hero", ".hero-apparatus", ".hero-apparatus-stage", ".hero-apparatus-svg", ".ha-core", ".particle-field"]) {
      const el = document.querySelector(sel);
      if (!el) { out[sel] = null; continue; }
      const b = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      out[sel] = { w: Math.round(b.width), h: Math.round(b.height), t: Math.round(b.top), l: Math.round(b.left), pos: cs.position, disp: cs.display, anim: cs.animationName };
    }
    const svg = document.querySelector(".hero-apparatus-svg");
    out.svgAttr = svg ? { vb: svg.getAttribute("viewBox"), par: svg.getAttribute("preserveAspectRatio") } : null;
    out.svgBBox = svg ? (() => { try { const bb = svg.getBBox(); return { x: bb.x, y: bb.y, w: bb.width, h: bb.height }; } catch (e) { return String(e); } })() : null;
    return out;
  });
  console.log(JSON.stringify(r, null, 2));
  await b.close();
})();
