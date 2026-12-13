const fs = require("fs");
const zlib = require("zlib");
const path = require("path");

function decodePNG(buf) {
  let off = 8;
  let w = 0, h = 0, bitDepth = 0, colorType = 0;
  const idat = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString("ascii", off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === "IHDR") {
      w = data.readUInt32BE(0); h = data.readUInt32BE(4);
      bitDepth = data[8]; colorType = data[9];
    } else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
    off += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : 1;
  const stride = w * bpp;
  const out = Buffer.alloc(h * stride);
  let pos = 0;
  for (let y = 0; y < h; y++) {
    const filter = raw[pos++];
    const line = raw.subarray(pos, pos + stride);
    pos += stride;
    const cur = out.subarray(y * stride, (y + 1) * stride);
    const prev = y > 0 ? out.subarray((y - 1) * stride, y * stride) : Buffer.alloc(stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? cur[x - bpp] : 0;
      const b = prev[x];
      const c = x >= bpp ? prev[x - bpp] : 0;
      let v = line[x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      cur[x] = v & 0xff;
    }
  }
  return { w, h, bpp, data: out };
}

function barTop(img, x) {
  const { w, h, bpp, data } = img;
  for (let y = 0; y < h; y++) {
    const i = (y * w + x) * bpp;
    if (data[i] > 180 && data[i + 1] < 90 && data[i + 2] < 90) return y;
  }
  return -1;
}

function pixel(img, x, y) {
  const i = (y * img.w + x) * img.bpp;
  return [img.data[i], img.data[i + 1], img.data[i + 2]];
}

const dir = process.argv[2];
const files = fs.readdirSync(dir).filter((f) => f.endsWith(".png")).sort();
const rows = [];
files.forEach((f, i) => {
  const img = decodePNG(fs.readFileSync(path.join(dir, f)));
  const y = barTop(img, 30);
  const c = pixel(img, 720, 420);
  rows.push({ frame: i, t: +(i / 25).toFixed(2), barY: y, center: c });
});
const moving = rows.filter((r) => r.barY >= 0);
const first = moving[0], last = moving[moving.length - 1];
console.log(dir, "frames:", rows.length, "bar detected:", moving.length);
console.log("bar y range:", first && first.barY, "->", last && last.barY);
// print a compact trace of the bar position
console.log(rows.map((r) => `${r.t}s:${r.barY}`).join("  "));
// detect a plateau (frozen frames)
let plateau = 0, maxPlateau = 0;
for (let i = 1; i < moving.length; i++) {
  if (moving[i].barY === moving[i - 1].barY) { plateau++; maxPlateau = Math.max(maxPlateau, plateau); }
  else plateau = 0;
}
console.log("longest identical-y run:", maxPlateau, "frames");
