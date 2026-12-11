import { useEffect, useRef } from "react";
import { useReducedMotion } from "../../hooks/useReducedMotion";
import { ParticleField } from "./ParticleField";

/**
 * The hero centrepiece: an "evaluation chain" apparatus.
 *
 * Three tilted orbit rings carry glass nodes around a hexagonal glass core —
 * rings read as the evaluation pipeline, nodes as trace spans, the core as the
 * agent under test. No sphere anywhere: the silhouette is a faceted crystal
 * wrapped by rings, which is what makes it recognisable at a glance.
 *
 * Everything animated is either a compositor transform or a SMIL motion path;
 * nothing here triggers layout.
 */

/* orbit rings: rx / ry of the ellipse, tilt of its plane, and the path the
   nodes travel. Kept as data so the SVG stays declarative. */
const RINGS = [
  { rx: 336, ry: 98, tilt: -14, dur: 11, nodeDur: [17, 23], arc: 0.22 },
  { rx: 268, ry: 76, tilt: 16, dur: 15, nodeDur: [13, 19], arc: 0.19 },
  { rx: 196, ry: 56, tilt: -38, dur: 19, nodeDur: [9, 15], arc: 0.16 },
] as const;

const CX = 430;
const CY = 172;

/** regular hexagon path centred on the origin */
function hexagon(r: number): string {
  const pts = Array.from({ length: 6 }, (_, i) => {
    const a = (Math.PI / 3) * i - Math.PI / 2;
    return `${(Math.cos(a) * r).toFixed(2)},${(Math.sin(a) * r).toFixed(2)}`;
  });
  return `M${pts.join("L")}Z`;
}

/** ellipse as a motion path, centred on the origin */
function ellipsePath(rx: number, ry: number): string {
  return `M${-rx},0a${rx},${ry} 0 1,0 ${rx * 2},0a${rx},${ry} 0 1,0 ${-rx * 2},0`;
}

export function HeroApparatus() {
  const stage = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();

  useEffect(() => {
    if (reduced) return;
    const el = stage.current;
    if (!el) return;
    if (window.matchMedia("(hover: none)").matches) return;

    let raf = 0;
    let px = 0;
    let py = 0;
    const paint = () => {
      raf = 0;
      el.style.setProperty("--px", `${px.toFixed(1)}px`);
      el.style.setProperty("--py", `${py.toFixed(1)}px`);
    };
    const onMove = (event: PointerEvent) => {
      px = (event.clientX / window.innerWidth - 0.5) * 22;
      py = (event.clientY / window.innerHeight - 0.5) * 16;
      if (!raf) raf = requestAnimationFrame(paint);
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      window.removeEventListener("pointermove", onMove);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [reduced]);

  return (
    <div className={`hero-apparatus${reduced ? " hero-apparatus--still" : ""}`} aria-hidden="true">
      <ParticleField count={44} />
      <div ref={stage} className="hero-apparatus-stage">
        <svg className="hero-apparatus-svg" viewBox="0 0 860 344" preserveAspectRatio="xMidYMid meet">
          <defs>
            <radialGradient id="ha-bloom" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#8fa8ff" stopOpacity="0.34" />
              <stop offset="42%" stopColor="#a58bff" stopOpacity="0.14" />
              <stop offset="72%" stopColor="#7fd8f5" stopOpacity="0.05" />
              <stop offset="100%" stopColor="#7fd8f5" stopOpacity="0" />
            </radialGradient>

            <linearGradient id="ha-ring" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#4fc0f0" stopOpacity="0.95" />
              <stop offset="50%" stopColor="#6f7ff0" stopOpacity="0.7" />
              <stop offset="100%" stopColor="#9f7ff2" stopOpacity="0.95" />
            </linearGradient>

            <linearGradient id="ha-arc" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#37d3e8" stopOpacity="0" />
              <stop offset="55%" stopColor="#6fb4ff" stopOpacity="0.85" />
              <stop offset="82%" stopColor="#ffffff" stopOpacity="1" />
              <stop offset="100%" stopColor="#b79bff" stopOpacity="0.9" />
            </linearGradient>

            <linearGradient id="ha-glass" x1="12%" y1="0%" x2="88%" y2="100%">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.98" />
              <stop offset="30%" stopColor="#d6e8ff" stopOpacity="0.86" />
              <stop offset="66%" stopColor="#a9b6fb" stopOpacity="0.72" />
              <stop offset="100%" stopColor="#8f7be8" stopOpacity="0.82" />
            </linearGradient>

            <linearGradient id="ha-glass-inner" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.96" />
              <stop offset="48%" stopColor="#8fb8ff" stopOpacity="0.6" />
              <stop offset="100%" stopColor="#7a5ce8" stopOpacity="0.74" />
            </linearGradient>

            <radialGradient id="ha-node" cx="35%" cy="30%" r="70%">
              <stop offset="0%" stopColor="#ffffff" />
              <stop offset="45%" stopColor="#9fd2ff" />
              <stop offset="100%" stopColor="#6f7ff0" />
            </radialGradient>

            <linearGradient id="ha-sheen" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.95" />
              <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
            </linearGradient>

            <clipPath id="ha-hex-clip">
              <path d={hexagon(62)} />
            </clipPath>
          </defs>

          {/* ambient bloom — a plain gradient, so it can never be clipped into a box */}
          <ellipse cx={CX} cy={CY} rx="400" ry="168" fill="url(#ha-bloom)" />

          {/* ── orbit rings: the evaluation pipeline ── */}
          <g transform={`translate(${CX} ${CY})`}>
            {RINGS.map(({ rx, ry, tilt, dur, nodeDur, arc }, i) => (
              <g key={i} transform={`rotate(${tilt})`}>
                {/* the ring itself */}
                <ellipse
                  className="ha-ring"
                  rx={rx}
                  ry={ry}
                  fill="none"
                  stroke="url(#ha-ring)"
                  strokeWidth="1.2"
                  pathLength={100}
                />
                {/* energy arc travelling the ring */}
                <ellipse
                  className="ha-arc"
                  rx={rx}
                  ry={ry}
                  fill="none"
                  stroke="url(#ha-arc)"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  pathLength={100}
                  strokeDasharray={`${arc * 100} ${100 - arc * 100}`}
                  style={{ animationDuration: `${dur}s`, animationDirection: i % 2 ? "reverse" : "normal" }}
                />
                {/* glass nodes riding the ring = trace spans */}
                {nodeDur.map((nd, j) => (
                  <circle key={j} className="ha-node" r={i === 0 ? 6 : i === 1 ? 5 : 4} fill="url(#ha-node)">
                    {!reduced && (
                      <animateMotion
                        dur={`${nd}s`}
                        repeatCount="indefinite"
                        path={ellipsePath(rx, ry)}
                        begin={`${-nd * (j / nodeDur.length)}s`}
                      />
                    )}
                    {!reduced && <animate attributeName="opacity" values="0.35;1;0.35" dur={`${nd / 2}s`} repeatCount="indefinite" />}
                  </circle>
                ))}
              </g>
            ))}
          </g>

          {/* ── the core: a faceted glass crystal, never a ball ── */}
          <g className="ha-core" transform={`translate(${CX} ${CY}) scale(1.28)`}>
            {/* soft ground reflection */}
            <ellipse className="ha-core-shadow" cx="0" cy="74" rx="58" ry="9" />

            <g className="ha-core-spin">
              {/* back plate — gives the crystal thickness */}
              <path className="ha-core-back" d={hexagon(66)} transform="translate(5 7)" />
              <path className="ha-core-body" d={hexagon(62)} />
              <path className="ha-core-edge" d={hexagon(62)} />

              {/* facets */}
              <g className="ha-core-facets" clipPath="url(#ha-hex-clip)">
                <path d="M0,0 L62,0 L31,54 Z" fill="url(#ha-sheen)" opacity="0.55" />
                <path d="M0,0 L-62,0 L-31,54 Z" fill="#ffffff" opacity="0.22" />
                <path d="M0,0 L31,54 L-31,54 Z" fill="#7f8cf5" opacity="0.16" />
                <path d="M0,-62 L0,0 M-62,0 L62,0 M-31,-54 L31,54 M31,-54 L-31,54" stroke="#ffffff" strokeWidth="1" opacity="0.55" fill="none" />
              </g>

              {/* inner crystal — the agent under test */}
              <path className="ha-core-inner" d={hexagon(30)} transform="rotate(30)" />
              <path className="ha-core-inner-edge" d={hexagon(30)} transform="rotate(30)" />
              <path className="ha-core-spark" d={hexagon(11)} transform="rotate(30)" />

              {/* specular streak that sweeps the crystal */}
              <g clipPath="url(#ha-hex-clip)">
                <rect className="ha-core-sheen" x="-90" y="-70" width="26" height="150" fill="url(#ha-sheen)" />
              </g>
            </g>
          </g>
        </svg>
      </div>
    </div>
  );
}
