const { chromium } = require("playwright");
const { decodePNG } = require("./png.cjs");
function findRow(img, x, test) {
  for (let y = 0; y < img.h; y++) {
    const i = (y * img.w + x) * img.bpp;
    if (test(img.data[i], img.data[i + 1], img.data[i + 2])) return y;
  }
  return -1;
}
const magenta = (r, g, b) => r > 170 && g < 100 && b > 170;

(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto("http://127.0.0.1:6006/", { waitUntil: "networkidle" });
  await page.waitForTimeout(1600);
  await page.addStyleTag({ content: `
    ::view-transition-group(*), ::view-transition-old(*), ::view-transition-new(*) { animation-duration: 2400ms !important; }
    .nav-glider { outline: 3px solid #ff00ff !important; }
  `});
  const box = await page.evaluate(() => {
    const r = document.querySelector(".nav-glider").getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), top: Math.round(r.top) };
  });
  console.log("glider before:", JSON.stringify(box));

  await page.click('.console-sidebar nav button:has-text("执行轨迹")');
  await page.waitForTimeout(900);

  const during = await page.evaluate(() => {
    const r = document.querySelector(".nav-glider").getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), top: Math.round(r.top) };
  });
  const buf = await page.screenshot();
  const img = decodePNG(buf);
  const painted = findRow(img, during.x, magenta);
  console.log("computed during:", JSON.stringify(during), "painted outline row:", painted);
  console.log("url:", await page.evaluate(() => location.search));
  await browser.close();
})();
