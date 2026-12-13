const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto("http://127.0.0.1:6006/", { waitUntil: "networkidle" });
  await page.waitForTimeout(1800);

  // observe the transition phases of a real navigation
  const phases = await page.evaluate(async () => {
    const nav = [...document.querySelectorAll(".console-nav button")];
    const content = document.querySelector(".console-content");
    const out = [];
    for (const [from, to] of [[0, 1], [1, 2], [2, 0], [0, 3]]) {
      if (document.querySelectorAll(".console-nav button")[from].getAttribute("aria-current") !== "page") {
        nav[from].click();
        await new Promise((r) => setTimeout(r, 600));
      }
      const t0 = performance.now();
      let tReady = 0, tDone = 0;
      const orig = content.startViewTransition.bind(content);
      content.startViewTransition = (cb) => {
        const vt = orig(cb);
        vt.ready.then(() => { tReady = performance.now() - t0; });
        vt.updateCallbackDone.then(() => { tDone = performance.now() - t0; });
        return vt;
      };
      nav[to].click();
      await new Promise((r) => setTimeout(r, 700));
      content.startViewTransition = orig;
      out.push({ from, to, ready: Math.round(tReady), updateDone: Math.round(tDone) });
    }
    return out;
  });
  console.log(JSON.stringify(phases, null, 1));
  await browser.close();
})();
