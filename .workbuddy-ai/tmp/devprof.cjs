const { chromium } = require("playwright");

function aggregate(profile) {
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const self = new Map();
  for (let i = 0; i < profile.samples.length; i++) {
    const node = byId.get(profile.samples[i]);
    if (!node) continue;
    const cf = node.callFrame;
    const key = `${cf.functionName || "(anon)"} @${cf.lineNumber + 1}`;
    self.set(key, (self.get(key) || 0) + (profile.timeDeltas[i] || 0));
  }
  return [...self.entries()].sort((a, b) => b[1] - a[1]);
}

(async () => {
  const browser = await chromium.launch({ args: ["--enable-gpu-rasterization", "--use-angle=d3d11"] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const client = await ctx.newCDPSession(page);
  await page.goto("http://localhost:5173/", { waitUntil: "networkidle" });
  await page.waitForTimeout(3000);
  await client.send("Profiler.enable");
  await client.send("Profiler.setSamplingInterval", { interval: 150 });
  await client.send("Profiler.start");
  await page.click('.console-sidebar nav button:has-text("评估分析")');
  await page.waitForTimeout(1200);
  const { profile } = await client.send("Profiler.stop");
  const rows = aggregate(profile).filter(([k]) => !k.startsWith("(idle)") && !k.startsWith("(program)"));
  console.log("top self-time (dev build):");
  rows.slice(0, 18).forEach(([k, v]) => console.log(String(Math.round(v / 1000)).padStart(5) + "ms  " + k));
  await browser.close();
})();
