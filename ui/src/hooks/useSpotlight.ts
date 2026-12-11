import { useEffect, useRef } from "react";

interface Options {
  /** max tilt in degrees; 0 disables the 3D tilt */
  tilt?: number;
  /** radius of the light in px */
  radius?: number;
}

/**
 * Pointer-tracked spotlight + optional 3D tilt.
 *
 * Writes CSS custom properties straight to the node inside a rAF, so moving the
 * mouse never triggers a React render.
 */
export function useSpotlight<T extends HTMLElement>({ tilt = 0, radius = 240 }: Options = {}) {
  const ref = useRef<T>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (window.matchMedia("(hover: none)").matches) return;

    el.style.setProperty("--spot-radius", `${radius}px`);
    let raf = 0;
    let next: { x: number; y: number; w: number; h: number } | null = null;

    const paint = () => {
      raf = 0;
      if (!next) return;
      const { x, y, w, h } = next;
      el.style.setProperty("--mx", `${x}px`);
      el.style.setProperty("--my", `${y}px`);
      if (tilt > 0) {
        const rx = ((y / h) - 0.5) * -2 * tilt;
        const ry = ((x / w) - 0.5) * 2 * tilt;
        el.style.setProperty("--rx", `${rx.toFixed(2)}deg`);
        el.style.setProperty("--ry", `${ry.toFixed(2)}deg`);
      }
    };

    const onMove = (event: PointerEvent) => {
      const rect = el.getBoundingClientRect();
      next = {
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
        w: rect.width || 1,
        h: rect.height || 1,
      };
      if (!raf) raf = requestAnimationFrame(paint);
    };

    const onLeave = () => {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      el.style.setProperty("--rx", "0deg");
      el.style.setProperty("--ry", "0deg");
    };

    el.addEventListener("pointermove", onMove, { passive: true });
    el.addEventListener("pointerleave", onLeave, { passive: true });
    return () => {
      if (raf) cancelAnimationFrame(raf);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerleave", onLeave);
    };
  }, [tilt, radius]);

  return ref;
}
