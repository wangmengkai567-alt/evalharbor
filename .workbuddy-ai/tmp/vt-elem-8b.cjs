const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto("http://localhost:5173/", { waitUntil: "networkidle" });
  const keys = await page.evaluate(async () => {
    const a = await import("/node_modules/.vite/deps/react-dom_client.js");
    const b = await import("/node_modules/.vite/deps/react.js");
    return { dom: Object.keys(a), domDefault: a.default ? Object.keys(a.default) : null, react: Object.keys(b).slice(0, 10) };
  });
  console.log(JSON.stringify(keys));
  await browser.close();
})();
