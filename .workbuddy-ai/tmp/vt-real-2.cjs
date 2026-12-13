const { chromium } = require("playwright");
const { decodePNG } = require("./png.cjs");

function findRow(img, x, test) {
  for (let y = 0; y < img.h; y++) {
    const i = (y * img.w + x) * img.bpp;
    if (test(img.data[i], img.data[i + 1], img.data[i + 2])) return y;
  }
  return -1;
}
function pixel(img, x, y) {
  const i = (y * img.w + x) * img.bpp;
  return [img.data[i], img.data[i + 1], img.data[i + 2]];
}
const magenta = (r, g, b) => r > 180 && g < 90 && b > 180;

(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto("http://127.0.0.1:6006/", { waitUntil: "networkidle" });
  await page.waitForTimeout(1600);

  await page.addStyleTag({ content: `
    ::view-transition-group(*), ::view-transition-old(*), ::view-transition-new(*) { animation-duration: 2400ms !important; }
    .nav-glider { outline: 2px solid #ff00ff !important; outline-offset: 0 !important; }
  `});

  const t0 = Date.now();
  await page.click('.console-sidebar nav button:has-text("执行轨迹")');

  const out = [];
  for (const wait of [250, 700, 1200, 1700]) {
    const elapsed = Date.now() - t0;
    if (wait > elapsed) await page.waitForTimeout(wait - elapsed);
    const buf = await page.screenshot();
    const img = decodePNG(buf);
    out.push({
      at: Date.now() - t0,
      gliderTop: findRow(img, 20, magenta),
      center: pixel(img, 760, 430),
    });
  }
  console.log(JSON.stringify(out));
  console.log("url:", await page.evaluate(() => location.search));
  await browser.close();
})();
