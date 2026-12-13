const fs = require("fs");
const path = require("path");
const { decodePNG } = require("./png.cjs");
const dir = "D:/My_workspace/A2E/.workbuddy-ai/screenshots/motion/vt-real/fr";
const files = fs.readdirSync(dir).filter((f) => f.endsWith(".png")).sort();
let prev = null;
const rows = [];
for (const f of files) {
  const img = decodePNG(fs.readFileSync(path.join(dir, f)));
  // sample the content region only (x 160..1060, y 40..640)
  const sig = [];
  for (let y = 40; y < 640; y += 12) for (let x = 170; x < 1050; x += 12) {
    const i = (y * img.w + x) * img.bpp;
    sig.push(img.data[i], img.data[i + 1], img.data[i + 2]);
  }
  if (prev) {
    let d = 0;
    for (let i = 0; i < sig.length; i++) d += Math.abs(sig[i] - prev[i]);
    rows.push({ f, diff: Math.round(d / sig.length) });
  }
  prev = sig;
}
rows.sort((a, b) => b.diff - a.diff);
console.log(rows.slice(0, 10).map((r) => `${r.f}:${r.diff}`).join("  "));
