const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const warnings = [];
  page.on("console", (m) => { if (m.type() === "warning" || m.type() === "error") warnings.push(m.text().slice(0, 160)); });
  await page.goto("http://localhost:5173/", { waitUntil: "networkidle" });
  await page.waitForTimeout(1500);

  const res = await page.evaluate(async () => {
    const React = await import("/node_modules/.vite/deps/react.js");
    const { createRoot, flushSync } = await import("/node_modules/.vite/deps/react-dom_client.js");
    const host = document.createElement("div");
    host.style.cssText = "position:fixed;right:20px;bottom:20px;width:220px;height:120px;background:#fff;border:1px solid #ccc;z-index:2147483647";
    document.body.appendChild(host);
    const root = createRoot(host);

    const Render = ({ step }) => React.createElement("div", { style: { padding: 8, fontSize: 13 } }, `step=${step}`);
    flushSync(() => root.render(React.createElement(Render, { step: 0 })));

    const before = host.textContent;
    let insideSync = null;
    const t = host.startViewTransition(() => {
      flushSync(() => root.render(React.createElement(Render, { step: 1 })));
      // read the DOM immediately after flushSync returns, inside the callback
      insideSync = host.textContent;
    });
    await t.finished;
    return { before, insideSync, after: host.textContent };
  });
  console.log(JSON.stringify(res));
  console.log("warnings:", warnings.length ? warnings.slice(0, 3) : "none");
  await browser.close();
})();
