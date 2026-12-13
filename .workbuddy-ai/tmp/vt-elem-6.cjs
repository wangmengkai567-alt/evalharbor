const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.goto("http://127.0.0.1:6006/", { waitUntil: "networkidle" });
  await page.waitForTimeout(1500);

  const r = await page.evaluate(async () => {
    const c = document.querySelector(".console-content");
    c.scrollTop = 300;
    const before = { scrollTop: c.scrollTop, scrollH: c.scrollHeight, clientH: c.clientHeight };

    const t = c.startViewTransition(() => {
      // keep the same scroll container, change its inner content only
      c.firstElementChild?.setAttribute("data-probe", "1");
    });
    const during = { scrollTop: c.scrollTop, scrollbarWidth: c.offsetWidth - c.clientWidth };
    await t.finished;
    const after = { scrollTop: c.scrollTop, scrollH: c.scrollHeight, clientH: c.clientHeight };
    return { before, during, after };
  });
  console.log("scroll", JSON.stringify(r));

  // rapid consecutive transitions
  const rapid = await page.evaluate(async () => {
    const c = document.querySelector(".console-content");
    const results = [];
    const run = (label) => {
      try {
        const t = c.startViewTransition(() => {
          const d = document.createElement("div");
          d.textContent = label;
          c.appendChild(d);
        });
        results.push({ label, ok: true, ready: !!t.ready });
        return t;
      } catch (e) {
        results.push({ label, ok: false, err: String(e).slice(0, 80) });
        return null;
      }
    };
    const t1 = run("A");
    await new Promise((r) => setTimeout(r, 40));
    const t2 = run("B");
    await new Promise((r) => setTimeout(r, 40));
    const t3 = run("C");
    await Promise.allSettled([t1?.finished, t2?.finished, t3?.finished]);
    return { results, final: c.lastElementChild?.textContent };
  });
  console.log("rapid", JSON.stringify(rapid));
  await browser.close();
})();
