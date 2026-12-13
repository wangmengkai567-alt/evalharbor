const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text().slice(0, 120)); });
  await page.goto("http://127.0.0.1:6006/", { waitUntil: "networkidle" });
  await page.waitForTimeout(1800);

  // two clicks in the same task — the classic stale-callback race
  const r = await page.evaluate(async () => {
    const nav = [...document.querySelectorAll(".console-nav button")];
    nav[3].click();  // 执行轨迹
    nav[5].click();  // 测试集管理 (same tick)
    await new Promise((res) => setTimeout(res, 900));
    return {
      url: location.search,
      h1: document.querySelector(".console-content h1")?.textContent?.slice(0, 12),
      aria: nav.findIndex((b) => b.getAttribute("aria-current") === "page"),
    };
  });
  console.log("same-tick race:", JSON.stringify(r));

  // three in the same tick, last should win
  const r2 = await page.evaluate(async () => {
    const nav = [...document.querySelectorAll(".console-nav button")];
    nav[0].click(); nav[2].click(); nav[4].click();
    await new Promise((res) => setTimeout(res, 900));
    return { url: location.search, aria: nav.findIndex((b) => b.getAttribute("aria-current") === "page") };
  });
  console.log("triple same-tick:", JSON.stringify(r2));
  console.log("errors:", errors.length ? errors.slice(0, 4) : "none");
  await browser.close();
})();
