const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text().slice(0, 120)); });
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  await page.goto("http://127.0.0.1:6006/", { waitUntil: "networkidle" });
  await page.waitForTimeout(1600);

  // back / forward
  await page.click('.console-sidebar nav button:has-text("实验管理")');
  await page.waitForTimeout(500);
  await page.click('.console-sidebar nav button:has-text("评估分析")');
  await page.waitForTimeout(500);
  const s1 = await page.evaluate(() => location.search);
  await page.goBack(); await page.waitForTimeout(500);
  const s2 = await page.evaluate(() => ({ url: location.search, h1: document.querySelector(".console-content h1")?.textContent?.slice(0, 12), aria: [...document.querySelectorAll(".console-nav button")].findIndex((b) => b.getAttribute("aria-current") === "page") }));
  await page.goForward(); await page.waitForTimeout(500);
  const s3 = await page.evaluate(() => ({ url: location.search, h1: document.querySelector(".console-content h1")?.textContent?.slice(0, 12), aria: [...document.querySelectorAll(".console-nav button")].findIndex((b) => b.getAttribute("aria-current") === "page") }));
  console.log("forward url:", s1);
  console.log("back:", JSON.stringify(s2));
  console.log("forward again:", JSON.stringify(s3));

  // long -> short scroll
  await page.goto("http://127.0.0.1:6006/?workspace=1&view=trace", { waitUntil: "networkidle" });
  await page.waitForTimeout(1500);
  const beforeScroll = await page.evaluate(() => { const c = document.querySelector(".console-content"); c.scrollTop = 400; return c.scrollTop; });
  await page.click('.console-sidebar nav button:has-text("首页")');
  await page.waitForTimeout(600);
  const afterScroll = await page.evaluate(() => document.querySelector(".console-content").scrollTop);
  console.log("scroll before:", beforeScroll, "after:", afterScroll);

  // deep link
  await page.goto("http://127.0.0.1:6006/?workspace=1&view=evaluation", { waitUntil: "networkidle" });
  await page.waitForTimeout(1200);
  console.log("deep link:", JSON.stringify(await page.evaluate(() => ({ url: location.search, h1: document.querySelector(".console-content h1")?.textContent?.slice(0, 12), aria: [...document.querySelectorAll(".console-nav button")].findIndex((b) => b.getAttribute("aria-current") === "page") }))));
  console.log("errors:", errors.length ? errors.slice(0, 4) : "none");
  await browser.close();
})();
