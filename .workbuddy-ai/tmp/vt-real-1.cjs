const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") errors.push(m.text().slice(0, 160)); });
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  await page.goto("http://127.0.0.1:6006/", { waitUntil: "networkidle" });
  await page.waitForTimeout(1600);

  const before = await page.evaluate(() => ({
    url: location.search,
    h1: document.querySelector(".console-content h1")?.textContent?.slice(0, 20),
    enter: document.querySelector(".console-content")?.className,
  }));

  await page.click('.console-sidebar nav button:has-text("评测任务")');
  await page.waitForTimeout(600);

  const after = await page.evaluate(() => ({
    url: location.search,
    h1: document.querySelector(".console-content h1")?.textContent?.slice(0, 20),
    enter: document.querySelector(".console-content")?.className,
    aria: [...document.querySelectorAll(".console-nav button")].map((b) => b.getAttribute("aria-current")),
  }));

  console.log("before", JSON.stringify(before));
  console.log("after ", JSON.stringify(after));
  console.log("errors:", errors.length ? errors.slice(0, 5) : "none");
  await browser.close();
})();
