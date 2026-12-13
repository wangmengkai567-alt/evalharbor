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
  await page.waitForTimeout(1500);

  // stretch every view-transition animation to 2s so timing noise cannot hide a freeze
  await page.addStyleTag({ content: `
    ::view-transition-group(root),
    ::view-transition-old(root),
    ::view-transition-new(root),
    ::view-transition-image-pair(root) { animation-duration: 2000ms !important; }
  `});

  await page.evaluate((mode) => {
    const bar = document.createElement("div");
    bar.id = "probe-bar";
    bar.style.cssText = "position:fixed;left:0;top:0;width:60px;height:24px;background:#ff0000;z-index:2147483647;will-change:transform";
    document.body.appendChild(bar);
    const t0 = performance.now();
    const tick = (now) => {
      const t = Math.min(1, (now - t0) / 4000);
      bar.style.transform = `translate3d(0, ${40 + t * 700}px, 0)`;
      if (t < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);

    setTimeout(() => {
      const content = document.querySelector(".console-content");
      const swap = () => {
        content.innerHTML = '<div style="height:100%;background:#1e3a8a;color:#fff;display:grid;place-items:center;font-size:32px">NEW VIEW</div>';
      };
      window.__vtAt = performance.now();
      if (mode === "element") content.startViewTransition(swap);
      else document.startViewTransition(swap);
    }, 300);
  }, MODE);

  const samples = [];
  for (const delay of [200, 700, 1200, 1700, 2300]) {
    await page.waitForTimeout(delay - (samples.length ? [200, 700, 1200, 1700, 2300][samples.length - 1] : 0));
    const buf = await page.screenshot();
    const img = decodePNG(buf);
    const anims = await page.evaluate(() => document.getAnimations().map((a) => Math.round(a.effect.getTiming().duration)));
    samples.push({ delay, barY: barTop(img, 30), center: pixel(img, 760, 430), anims: anims.filter((d) => d > 500) });
  }
  console.log(MODE, JSON.stringify(samples, null, 1));
  await browser.close();
})();
