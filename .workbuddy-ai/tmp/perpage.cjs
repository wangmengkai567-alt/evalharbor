const { chromium } = require("playwright");
const PAGES = [
  ["评测任务", "评测任务"],
  ["实验管理", "实验管理"],
  ["执行轨迹", "执行轨迹"],
  ["评估分析", "评估分析"],
  ["测试集管理", "测试集管理"],
];
(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
  for (const [label, target] of PAGES) {
    const runs = [];
    for (let r = 0; r < 2; r++) {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await ctx.newPage();
      const client = await ctx.newCDPSession(page);
      await page.goto("http://127.0.0.1:6006/", { waitUntil: "networkidle" });
      await page.waitForTimeout(2000);
      await client.send("Tracing.start", { categories: "devtools.timeline", transferMode: "ReturnAsStream" });
      await page.click(`.console-sidebar nav button:has-text("${target}")`);
      await page.waitForTimeout(1200);
      const done = new Promise((res) => client.once("Tracing.tracingComplete", res));
      await client.send("Tracing.end");
      const { stream } = await done;
      let raw = "";
      for (;;) { const c = await client.send("IO.read", { handle: stream }); raw += c.data || ""; if (c.eof) break; }
      await client.send("IO.close", { handle: stream });
      const ev = (JSON.parse(raw).traceEvents || []).filter((e) => e.ph === "X" && e.name === "Layout");
      const nodes = await page.evaluate(() => document.querySelectorAll(".console-content *").length);
      runs.push({ layout: +(Math.max(0, ...ev.map((e) => e.dur / 1000))).toFixed(1), nodes });
      await ctx.close();
    }
    console.log(label.padEnd(6), "maxLayout:", runs.map((x) => x.layout).join("/"), "ms | nodes:", runs[0].nodes);
  }
  await browser.close();
})();
