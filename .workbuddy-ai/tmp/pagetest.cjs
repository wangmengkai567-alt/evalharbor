const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto("http://localhost:5173/", { waitUntil: "networkidle" });
  await page.waitForTimeout(1200);
  const res = await page.evaluate(async () => {
    const nav = document.querySelector(".console-sidebar nav");
    const buttons = [...nav.querySelectorAll("button")];
    const content = document.querySelector(".console-content");
    const samples = [];
    const t0 = performance.now();
    buttons[3].click(); // trace
    await new Promise((r) => {
      const tick = () => {
        const vis = [...content.querySelectorAll(".console-page, .workspace, .dashboard")].filter((el) => !el.closest("[hidden]"));
        const first = vis[0]?.firstElementChild;
        samples.push({
          t: Math.round(performance.now() - t0),
          cls: content.className,
          op: first ? getComputedStyle(first).opacity : null,
          tr: first ? getComputedStyle(first).transform.slice(0, 40) : null,
        });
        if (performance.now() - t0 < 500) requestAnimationFrame(tick);
        else r();
      };
      requestAnimationFrame(tick);
    });
    return samples.filter((_, i) => i % 3 === 0);
  });
  console.log(JSON.stringify(res, null, 1).slice(0, 1800));
  await browser.close();
})();
