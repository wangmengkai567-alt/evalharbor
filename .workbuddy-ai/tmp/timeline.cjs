const { chromium } = require("playwright");

(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();

  await page.addInitScript(() => {
    window.__marks = {};
    const mark = (k, t) => { if (window.__marks[k] === undefined) window.__marks[k] = Math.round((t ?? performance.now()) * 10) / 10; };

    // click timestamp (capture phase, before React handlers)
    document.addEventListener("click", (e) => {
      const btn = e.target.closest && e.target.closest(".console-nav button");
      if (btn) mark("click");
    }, true);

    const orig = Element.prototype.startViewTransition;
    if (orig) {
      Element.prototype.startViewTransition = function (cb) {
        mark("vtCall");
        const wrapped = () => {
          mark("cbStart");
          const r = cb();
          mark("cbEnd");
          return r;
        };
        const vt = orig.call(this, wrapped);
        vt.ready.then(() => {
          mark("ready");
          requestAnimationFrame(() => mark("firstFrameAfterReady"));
        });
        vt.updateCallbackDone.then(() => mark("updateDone"));
        vt.finished.then(() => mark("finished")).catch(() => {});
        return vt;
      };
    }

    // glider response: first transform change after a click
    const poll = () => {
      const g = document.querySelector(".nav-glider");
      if (g) {
        const t = getComputedStyle(g).transform;
        if (window.__gliderLast !== undefined && t !== window.__gliderLast && window.__marks.click !== undefined && window.__marks.gliderMove === undefined) {
          mark("gliderMove");
        }
        window.__gliderLast = t;
      }
      requestAnimationFrame(poll);
    };
    requestAnimationFrame(poll);
  });

  await page.goto("http://127.0.0.1:6006/", { waitUntil: "networkidle" });
  await page.waitForTimeout(2500);

  await page.evaluate(() => { window.__marks = {}; });
  await page.click('.console-sidebar nav button:has-text("评估分析")');
  await page.waitForTimeout(900);
  const cold = await page.evaluate(() => window.__marks);

  // second transition (warm)
  await page.evaluate(() => { window.__marks = {}; });
  await page.click('.console-sidebar nav button:has-text("首页")');
  await page.waitForTimeout(900);
  const warm = await page.evaluate(() => window.__marks);

  const fmt = (m) => {
    const base = m.click ?? 0;
    const rel = Object.fromEntries(Object.entries(m).map(([k, v]) => [k, +(v - base).toFixed(1)]));
    return rel;
  };
  console.log("cold (first transition):", JSON.stringify(fmt(cold)));
  console.log("warm (second transition):", JSON.stringify(fmt(warm)));
  await browser.close();
})();
