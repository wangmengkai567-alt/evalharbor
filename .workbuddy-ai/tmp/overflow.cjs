const { chromium } = require("playwright");
(async () => {
  const b = await chromium.launch({ args: ["--use-angle=d3d11"] });
  const bad = [];
  for (const [w,h] of [[1920,1080],[1600,900],[1440,900],[1280,800]]) {
    const ctx = await b.newContext({ viewport:{width:w,height:h} });
    const p = await ctx.newPage();
    for (const [n,q] of [["home",""],["tasks","?view=tasks"],["experiments","?view=experiments"],["trace","?view=trace"],["evaluation","?view=evaluation"],["datasets","?view=datasets"]]) {
      await p.goto("http://127.0.0.1:5173/"+q, { waitUntil:"networkidle" });
      await p.waitForTimeout(1500);
      const r = await p.evaluate(() => {
        const doc = document.documentElement;
        const hOver = doc.scrollWidth - doc.clientWidth;
        const c = document.querySelector(".console-content");
        const clipped = [];
        for (const el of document.querySelectorAll(".console-content *")) {
          const cs = getComputedStyle(el);
          if (cs.overflowX === "visible" && cs.display !== "inline") {
            const r = el.getBoundingClientRect();
            if (r.width > 0 && r.right > window.innerWidth + 1) clipped.push(el.className || el.tagName);
          }
        }
        return { hOver, vScroll: c ? c.scrollHeight - c.clientHeight : 0, clipped: clipped.slice(0,4) };
      });
      if (r.hOver > 0 || r.clipped.length) bad.push(`${n}-${w}: hOver=${r.hOver} clipped=${JSON.stringify(r.clipped)}`);
    }
    await ctx.close();
  }
  console.log(bad.length ? bad.join("\n") : "no horizontal overflow / clipping at any resolution");
  await b.close();
})();
