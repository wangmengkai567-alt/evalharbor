const { chromium } = require("playwright");
const { decodePNG } = require("./png.cjs");
function pixel(img, x, y) { const i = (y * img.w + x) * img.bpp; return [img.data[i], img.data[i+1], img.data[i+2]]; }
(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto("http://127.0.0.1:6006/", { waitUntil: "networkidle" });
  await page.waitForTimeout(1600);
  await page.addStyleTag({ content: `::view-transition-group(*), ::view-transition-old(*), ::view-transition-new(*) { animation-duration: 2400ms !important; }` });
  const started = await page.evaluate(() => {
    const c = document.querySelector(".console-content");
    c.startViewTransition(() => {
      c.innerHTML = '<div style="height:100%;background:#1e3a8a"></div>';
    });
    return true;
  });
  await page.waitForTimeout(1100);
  const buf = await page.screenshot({ path: "D:/My_workspace/A2E/.workbuddy-ai/screenshots/motion/vt-elem/mid-transition-2.png" });
  const img = decodePNG(buf);
  console.log("center", pixel(img, 760, 430), "sidebar px", pixel(img, 100, 300), "started", started);
  await browser.close();
})();
