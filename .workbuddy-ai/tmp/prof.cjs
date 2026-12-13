const { chromium } = require("playwright");
const fs = require("fs");

const BASE = "http://127.0.0.1:6006/";
const TARGETS = [
  { name: "eval", label: "评估分析", from: "" },
  { name: "datasets", label: "测试集管理", from: "" },
  { name: "tasks", label: "评测任务", from: "" },
];
const RUNS = 5;

function aggregate(profile) {
  const { nodes, samples, timeDeltas } = profile;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const self = new Map();
  for (let i = 0; i < samples.length; i++) {
    const node = byId.get(samples[i]);
    if (!node) continue;
    const cf = node.callFrame;
    const key = `${cf.functionName || "(anonymous)"} @ ${(cf.url || "").split("/").pop()}:${cf.lineNumber + 1}`;
    const dt = timeDeltas[i] || 0;
    self.set(key, (self.get(key) || 0) + dt);
  }
  return [...self.entries()].sort((a, b) => b[1] - a[1]);
}

(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
  const out = {};

  for (const target of TARGETS) {
    for (const vt of ["on", "off"]) {
      const runs = [];
      const hot = new Map();
      for (let r = 0; r < RUNS; r++) {
        const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
        const page = await ctx.newPage();
        if (vt === "off") await page.addInitScript(() => { delete Element.prototype.startViewTransition; });
        const client = await ctx.newCDPSession(page);
        await page.goto(BASE, { waitUntil: "networkidle" });
        await page.waitForTimeout(2200);

        await client.send("Profiler.enable");
        await client.send("Profiler.setSamplingInterval", { interval: 200 });
        await client.send("Performance.enable");
        const before = await client.send("Performance.getMetrics");
        const longtasks = [];
        await page.evaluate(() => {
          window.__lt = [];
          new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lt.push(Math.round(e.duration)); }).observe({ type: "longtask", buffered: false });
        });

        await client.send("Profiler.start");
        const t0 = Date.now();
        await page.click(`.console-sidebar nav button:has-text("${target.label}")`);
        await page.waitForTimeout(1500);
        const wall = Date.now() - t0;
        const { profile } = await client.send("Profiler.stop");
        const after = await client.send("Performance.getMetrics");
        const lt = await page.evaluate(() => window.__lt);

        const pick = (m) => Object.fromEntries(m.metrics.filter((x) => ["ScriptDuration", "LayoutDuration", "RecalcStyleDuration", "TaskDuration", "Nodes"].includes(x.name)).map((x) => [x.name, x.value]));
        const b = pick(before), a = pick(after);
        runs.push({
          wall,
          longtasks: lt,
          script: +((a.ScriptDuration - b.ScriptDuration) * 1000).toFixed(1),
          layout: +((a.LayoutDuration - b.LayoutDuration) * 1000).toFixed(1),
          style: +((a.RecalcStyleDuration - b.RecalcStyleDuration) * 1000).toFixed(1),
          task: +((a.TaskDuration - b.TaskDuration) * 1000).toFixed(1),
          nodes: a.Nodes,
        });
        for (const [k, v] of aggregate(profile)) hot.set(k, (hot.get(k) || 0) + v);
        await ctx.close();
      }
      const med = (arr) => { const s = [...arr].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
      out[`${target.name}-${vt}`] = {
        median: {
          script: med(runs.map((r) => r.script)),
          layout: med(runs.map((r) => r.layout)),
          style: med(runs.map((r) => r.style)),
          task: med(runs.map((r) => r.task)),
          nodes: runs[0].nodes,
          longtaskMax: med(runs.map((r) => Math.max(0, ...r.longtasks))),
          longtaskCount: med(runs.map((r) => r.longtasks.length)),
        },
        runs: runs.map((r) => ({ script: r.script, task: r.task, lt: r.longtasks })),
        hot: [...hot.entries()].sort((x, y) => y[1] - x[1]).slice(0, 12).map(([k, v]) => [k, Math.round(v / RUNS / 1000)]),
      };
    }
  }
  await browser.close();
  fs.writeFileSync("prof.json", JSON.stringify(out, null, 1));
  for (const [k, v] of Object.entries(out)) {
    console.log(k, JSON.stringify(v.median));
  }
})();
