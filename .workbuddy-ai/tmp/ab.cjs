const { chromium } = require("playwright");

const RUNS = 4;

async function run(browser, vt) {
  const rows = [];
  for (let r = 0; r < RUNS; r++) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    if (vt === "off") await page.addInitScript(() => { delete Element.prototype.startViewTransition; });
    await page.goto("http://127.0.0.1:6006/", { waitUntil: "networkidle" });
    await page.waitForTimeout(2400);
    const data = await page.evaluate(async () => {
      const nav = [...document.querySelectorAll(".console-nav button")];
      const measure = async (i, label) => {
        const frames = [];
        let last = performance.now(), on = true;
        const t = (now) => { frames.push(now - last); last = now; if (on) requestAnimationFrame(t); };
        requestAnimationFrame(t);
        await new Promise((res) => setTimeout(res, 50));
        nav[i].click();
        await new Promise((res) => setTimeout(res, 700));
        on = false;
        return { label, worst: Math.round(Math.max(...frames.slice(1))) };
      };
      const cold = await measure(4, "eval-cold");
      await measure(0, "home");
      const warm = await measure(4, "eval-warm");
      await measure(0, "home");
      const warm2 = await measure(4, "eval-warm2");
      return [cold, warm, warm2];
    });
    rows.push(data);
    await ctx.close();
  }
  const flat = {};
  for (const row of rows) for (const x of row) (flat[x.label] ||= []).push(x.worst);
  const med = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
  return Object.fromEntries(Object.entries(flat).map(([k, v]) => [k, { median: med(v), all: v }]));
}

(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
  const on = await run(browser, "on");
  const off = await run(browser, "off");
  console.log("VT on :", JSON.stringify(on));
  console.log("VT off:", JSON.stringify(off));
  await browser.close();
})();
