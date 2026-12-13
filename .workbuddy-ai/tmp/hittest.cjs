const { chromium } = require("playwright");

(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto("http://127.0.0.1:6006/?workspace=1&view=experiments", { waitUntil: "networkidle" });
  await page.waitForTimeout(2000);

  const probe = await page.evaluate(async () => {
    const nav = [...document.querySelectorAll(".console-nav button")];
    nav[3].click();                       // 执行轨迹
    await new Promise((r) => setTimeout(r, 80)); // mid transition
    const hit = (x, y) => {
      const el = document.elementFromPoint(x, y);
      return el ? (el.className || el.tagName).toString().slice(0, 40) : null;
    };
    const content = document.querySelector(".console-content").getBoundingClientRect();
    return {
      contentCenter: hit(content.x + content.width / 2, content.y + content.height / 2),
      sidebarNav: hit(60, 240),
      header: hit(700, 30),
      auroraClickable: hit(1200, 700),
    };
  });
  console.log(JSON.stringify(probe));
  await browser.close();
})();
