import { useEffect, useRef } from "react";
import { useReducedMotion } from "../../hooks/useReducedMotion";

/**
 * Four-layer ambient background:
 *   1. pearl base wash
 *   2. slow aurora fields (transform-only, no filter per frame)
 *   3. pointer-reactive ambient light
 *   4. fine grain so large gradients never band
 *
 * Purely decorative: fixed, behind everything, never intercepts pointers.
 */
export function AuroraBackground() {
  const root = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();

  useEffect(() => {
    if (reduced) return;
    const el = root.current;
    if (!el) return;
    if (window.matchMedia("(hover: none)").matches) return;

    let raf = 0;
    let x = 0;
    let y = 0;
    const paint = () => {
      raf = 0;
      el.style.setProperty("--amb-x", `${x.toFixed(1)}px`);
      el.style.setProperty("--amb-y", `${y.toFixed(1)}px`);
    };
    const onMove = (event: PointerEvent) => {
      x = (event.clientX / window.innerWidth - 0.5) * 60;
      y = (event.clientY / window.innerHeight - 0.5) * 40;
      if (!raf) raf = requestAnimationFrame(paint);
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      window.removeEventListener("pointermove", onMove);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [reduced]);

  return (
    <div ref={root} className={`aurora${reduced ? " aurora--still" : ""}`} aria-hidden="true">
      <span className="aurora__blob aurora__blob--blue" />
      <span className="aurora__blob aurora__blob--cyan" />
      <span className="aurora__blob aurora__blob--violet" />
      <span className="aurora__blob aurora__blob--lilac" />
      <span className="aurora__sheen" />
      <span className="aurora__ambient" />
      <span className="aurora__grain" />
    </div>
  );
}
