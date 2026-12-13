const { chromium } = require("playwright");
(async () => {
  const b = await chromium.launch({ args: ["--use-angle=d3d11"] });
  const p = await b.newPage({ viewport:{width:1920,height:1080} });
  await p.goto("http://127.0.0.1:5173/?view=evaluation", { waitUntil:"networkidle" });
  await p.waitForTimeout(1800);
  // find the rightmost metric tooltip host and hover it
  const info = await p.evaluate(() => {
    let best = null;
    for (const el of document.querySelectorAll(".has-metric-tooltip")) {
      const r = el.getBoundingClientRect();
      if (!best || r.right > best.right) best = { right: Math.round(r.right), cls: String(el.className).slice(0,50) };
    }
    return best;
  });
  console.log("rightmost host:", JSON.stringify(info));
  const hosts = p.locator(".has-metric-tooltip");
  const n = await hosts.count();
  for (let i = n - 1; i >= Math.max(0, n - 6); i--) {
    const el = hosts.nth(i);
    if (await el.isVisible()) { await el.hover(); break; }
  }
  await p.waitForTimeout(500);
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
  console.log("visible tooltips:", JSON.stringify(r, null, 2));
  await b.close();
})();
