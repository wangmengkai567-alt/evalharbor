const { chromium } = require("playwright");

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await page.goto("http://localhost:5173/", { waitUntil: "networkidle" });
  await page.waitForTimeout(2500);

  const info = await page.evaluate(() => {
    const cards = [...document.querySelectorAll(".dashboard-stat")].map((el) => {
      const r = el.getBoundingClientRect();
      const copy = el.querySelector(".dashboard-stat-copy");
      const strong = el.querySelector(".dashboard-stat-value strong");
      const svg = el.querySelector(".dashboard-count-history");
      const cs = getComputedStyle(svg);
      return {
        w: Math.round(r.width), h: Math.round(r.height),
        text: strong?.textContent,
        copyW: copy ? Math.round(copy.getBoundingClientRect().width) : null,
        svg: svg ? { pos: cs.position, z: cs.zIndex, w: Math.round(svg.getBoundingClientRect().width) } : null,
        cols: getComputedStyle(el).gridTemplateColumns,
      };
    });
    const orb = document.querySelector(".hero-orb");
    const blade = document.querySelector(".hero-blade");
    const canvas = document.querySelector(".particle-field");
    const orbR = orb?.getBoundingClientRect();
    return {
      cards,
      orb: orbR ? { x: Math.round(orbR.x), y: Math.round(orbR.y), w: Math.round(orbR.width), h: Math.round(orbR.height), op: getComputedStyle(orb).opacity } : null,
      blade: blade ? { w: Math.round(blade.getBoundingClientRect().width), h: Math.round(blade.getBoundingClientRect().height), bg: getComputedStyle(blade).background.slice(0, 120), op: getComputedStyle(blade).opacity } : null,
      canvas: canvas ? { w: canvas.width, h: canvas.height, cw: Math.round(canvas.getBoundingClientRect().width) } : null,
    };
  });
  console.log(JSON.stringify(info, null, 2));
  await browser.close();
})();
