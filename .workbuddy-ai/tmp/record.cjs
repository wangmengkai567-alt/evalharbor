const { chromium } = require("playwright");
const fs = require("fs");
(async () => {
  const dir = "D:/My_workspace/A2E/.workbuddy-ai/screenshots/motion/video";
  fs.mkdirSync(dir, { recursive: true });
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    recordVideo: { dir, size: { width: 1440, height: 900 } },
  });
  const page = await ctx.newPage();
  await page.goto("http://localhost:5173/", { waitUntil: "networkidle" });
  await page.waitForTimeout(2200);
  // hover across the stat cards
  const cards = await page.$$(".dashboard-stat");
  for (const c of cards) {
    const b = await c.boundingBox();
    await page.mouse.move(b.x + b.width * 0.5, b.y + b.height * 0.5, { steps: 12 });
    await page.waitForTimeout(420);
  }
  await page.mouse.move(720, 600, { steps: 10 });
  await page.waitForTimeout(600);
  // navigate to trace
  await page.locator('.console-sidebar nav button:has-text("执行轨迹")').click();
  await page.waitForTimeout(1600);
  // expand a node
  const toggle = page.locator(".trace-node-toggle").first();
  if (await toggle.count()) { await toggle.click(); await page.waitForTimeout(900); }
  await page.waitForTimeout(600);
  await ctx.close();
  await browser.close();
  console.log(fs.readdirSync(dir).join("\n"));
})();
