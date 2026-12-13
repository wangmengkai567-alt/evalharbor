const { chromium } = require("playwright");
(async () => {
  const b = await chromium.launch({ args: ["--use-angle=d3d11"] });
  const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  await p.goto("http://127.0.0.1:5173/?view=experiments", { waitUntil: "networkidle" });
  await p.waitForTimeout(1800);
  const r = await p.evaluate(() => {
    const out = {};
    for (const s of [".console-content", ".console-workspace", ".workspace", ".console-page", ".console-history", ".catalog-table"]) {
      const el = document.querySelector(s);
      if (!el) { out[s] = null; continue; }
      const b = el.getBoundingClientRect(); const cs = getComputedStyle(el);
      out[s] = { h: Math.round(b.height), disp: cs.display, minH: cs.minHeight, flex: cs.flex, hidden: el.hidden };
    }
    return out;
  });
  console.log(JSON.stringify(r, null, 2));
  await b.close();
})();
