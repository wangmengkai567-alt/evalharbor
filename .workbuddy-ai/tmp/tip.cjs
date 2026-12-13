const { chromium } = require("playwright");
(async () => {
  const b = await chromium.launch({ args: ["--use-angle=d3d11"] });
  const p = await b.newPage({ viewport:{width:1920,height:1080} });
  await p.goto("http://127.0.0.1:5173/?view=evaluation", { waitUntil:"networkidle" });
  await p.waitForTimeout(1800);
  const r = await p.evaluate(() => {
    const out = [];
    for (const el of document.querySelectorAll(".console-content *")) {
      const b = el.getBoundingClientRect();
      if (b.right > window.innerWidth + 1) {
        const cs = getComputedStyle(el);
        out.push({ cls: String(el.className).slice(0,40), tag: el.tagName, right: Math.round(b.right), op: cs.opacity, vis: cs.visibility, disp: cs.display, pos: cs.position, pe: cs.pointerEvents });
      }
    }
    return out.slice(0, 8);
  });
  console.log(JSON.stringify(r, null, 2));
  await b.close();
})();
