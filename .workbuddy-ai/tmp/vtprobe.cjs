const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto("http://127.0.0.1:6006/", { waitUntil: "domcontentloaded" });
  const info = await page.evaluate(() => ({
    version: navigator.userAgent,
    hasVT: typeof document.startViewTransition === "function",
    hasCSSVT: CSS.supports("view-transition-name: none"),
    reduced: matchMedia("(prefers-reduced-motion: reduce)").matches,
  }));
  console.log(JSON.stringify(info, null, 1));
  await browser.close();
})();
