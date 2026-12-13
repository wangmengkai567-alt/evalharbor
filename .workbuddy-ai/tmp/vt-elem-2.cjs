const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const MODE = process.argv[2] || "element"; // element | document
const OUT = "D:/My_workspace/A2E/.workbuddy-ai/screenshots/motion/vt-elem";
fs.mkdirSync(OUT, { recursive: true });

(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    recordVideo: { dir: path.join(OUT, `raw-${MODE}`), size: { width: 1440, height: 900 } },
  });
  const page = await ctx.newPage();
  await page.goto("http://127.0.0.1:6006/", { waitUntil: "networkidle" });
  await page.waitForTimeout(1600);

  await page.evaluate((mode) => {
    // a live probe outside the content area: mimics the nav glider (rAF transform)
    const bar = document.createElement("div");
    bar.id = "probe-bar";
    bar.style.cssText = "position:fixed;left:0;top:0;width:60px;height:24px;background:#ff0000;z-index:2147483647;will-change:transform";
    document.body.appendChild(bar);

    let start = 0;
    const dur = 900;
    const tick = (now) => {
      if (!start) start = now;
      const t = Math.min(1, (now - start) / dur);
      bar.style.transform = `translate3d(0, ${40 + t * 600}px, 0)`;
      window.__barT = t;
      if (t < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);

    // start the transition 120ms in, while the bar is mid-flight
    setTimeout(() => {
      const content = document.querySelector(".console-content");
      const swap = () => {
        content.innerHTML = '<div style="height:100%;background:#1e3a8a;color:#fff;display:grid;place-items:center;font-size:32px">NEW VIEW</div>';
      };
      window.__vtStart = performance.now();
      if (mode === "element") content.startViewTransition(swap);
      else document.startViewTransition(swap);
    }, 120);
  }, MODE);

  await page.waitForTimeout(1400);
  const vtInfo = await page.evaluate(() => ({ vtStart: window.__vtStart, barT: window.__barT }));
  console.log("vt:", JSON.stringify(vtInfo));
  await ctx.close();
  await browser.close();

  const dir = path.join(OUT, `raw-${MODE}`);
  const file = fs.readdirSync(dir).find((f) => f.endsWith(".webm"));
  fs.renameSync(path.join(dir, file), path.join(OUT, `${MODE}.webm`));
  fs.rmSync(dir, { recursive: true, force: true });
  console.log("saved", path.join(OUT, `${MODE}.webm`));
})();
