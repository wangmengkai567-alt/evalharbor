const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto("http://127.0.0.1:6006/?workspace=1&view=evaluation", { waitUntil: "networkidle" });
  await page.waitForTimeout(2500);
  const info = await page.evaluate(() => {
    const c = document.querySelector(".console-content");
    const top = [...c.children].map((el) => ({
      cls: el.className.slice(0, 60),
      nodes: el.querySelectorAll("*").length,
      h: Math.round(el.getBoundingClientRect().height),
    }));
    // deepest expensive subtrees by node count
    const big = [...c.querySelectorAll("*")]
      .map((el) => ({ cls: (el.className || el.tagName).toString().slice(0, 50), n: el.querySelectorAll("*").length }))
      .filter((x) => x.n > 60)
      .sort((a, b) => b.n - a.n)
      .slice(0, 10);
    return { total: c.querySelectorAll("*").length, top, big };
  });
  console.log(JSON.stringify(info, null, 1));
  await browser.close();
})();
