const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto("http://127.0.0.1:6006/", { waitUntil: "networkidle" });
  await page.waitForTimeout(2000);
  const out = await page.evaluate(async () => {
    const content = document.querySelector(".console-content");
    const nav = [...document.querySelectorAll(".console-nav button")];
    const orig = content.startViewTransition.bind(content);
    const rows = [];
    for (let round = 0; round < 3; round++) {
      for (const [from, to] of [[0, 1], [1, 0]]) {
        nav[from].click();
        await new Promise((r) => setTimeout(r, 500));
        const t0 = performance.now();
        let ready = 0;
        content.startViewTransition = (cb) => { const vt = orig(cb); vt.ready.then(() => { ready = performance.now() - t0; }); return vt; };
        nav[to].click();
        await new Promise((r) => setTimeout(r, 700));
        content.startViewTransition = orig;
        rows.push({ round, from, to, ready: Math.round(ready) });
      }
    }
    return rows;
  });
  console.log(JSON.stringify(out));
  await browser.close();
})();
