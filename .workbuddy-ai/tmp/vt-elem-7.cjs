const { chromium } = require("playwright");
const { decodePNG } = require("./png.cjs");
function pixel(img, x, y) {
  const i = (y * img.w + x) * img.bpp;
  return [img.data[i], img.data[i + 1], img.data[i + 2]];
}
(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto("http://127.0.0.1:6006/", { waitUntil: "networkidle" });
  await page.waitForTimeout(1400);
  await page.addStyleTag({ content: `
    ::view-transition-group(*), ::view-transition-old(*), ::view-transition-new(*) { animation-duration: 3000ms !important; }
    /* simulate the existing .page-enter entry animation on the new view */
    .sim-enter > * { animation: simIn 280ms cubic-bezier(.22,.61,.36,1) both; }
    @keyframes simIn { from { opacity: 0; transform: translate3d(0,8px,0); } to { opacity: 1; transform: none; } }
  `});
  await page.evaluate(() => {
    const c = document.querySelector(".console-content");
    c.startViewTransition(() => {
      c.innerHTML = '<div class="sim-enter" style="height:100%"><div style="height:100%;background:#1e3a8a"></div></div>';
    });
  });
  await page.waitForTimeout(900);
  const buf = await page.screenshot();
  const img = decodePNG(buf);
  console.log("center during transition:", pixel(img, 760, 430));
  await browser.close();
})();
