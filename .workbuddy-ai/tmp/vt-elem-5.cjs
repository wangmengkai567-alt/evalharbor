const { chromium } = require("playwright");
const { decodePNG } = require("./png.cjs");

const MODE = process.argv[2] || "element";

function barTop(img, x) {
  for (let y = 0; y < img.h; y++) {
    const i = (y * img.w + x) * img.bpp;
    if (img.data[i] > 180 && img.data[i + 1] < 90 && img.data[i + 2] < 90) return y;
  }
  return -1;
}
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
    ::view-transition-group(*),
    ::view-transition-old(*),
    ::view-transition-new(*),
    ::view-transition-image-pair(*) { animation-duration: 3000ms !important; }
  `});

  await page.evaluate((mode) => {
    const bar = document.createElement("div");
    bar.id = "probe-bar";
    bar.style.cssText = "position:fixed;left:0;top:0;width:60px;height:24px;background:#ff0000;z-index:2147483647";
    document.body.appendChild(bar);
    window.__setBar = (y) => { bar.style.transform = `translate3d(0, ${y}px, 0)`; window.__barTarget = y; };
    window.__setBar(100);

    const content = document.querySelector(".console-content");
    const swap = () => {
      content.innerHTML = '<div style="height:100%;background:#1e3a8a;color:#fff;display:grid;place-items:center;font-size:32px">NEW VIEW</div>';
    };
    window.__vt = (mode === "element" ? content.startViewTransition(swap) : document.startViewTransition(swap));
    window.__vtAt = performance.now();
  }, MODE);

  const out = [];
  for (const [wait, target] of [[500, 100], [900, 320], [1300, 560], [1700, 200]]) {
    await page.waitForTimeout(wait - (out.length ? [500, 900, 1300, 1700][out.length - 1] : 0));
    await page.evaluate((y) => window.__setBar(y), target);
    const buf = await page.screenshot();
    const img = decodePNG(buf);
    const elapsed = await page.evaluate(() => Math.round(performance.now() - window.__vtAt));
    out.push({ elapsed, target, painted: barTop(img, 30), center: pixel(img, 760, 430) });
  }
  console.log(MODE, JSON.stringify(out));
  await browser.close();
})();
