import { useCallback, useEffect, useRef } from "react";
import { MOTION } from "../motion/config";

interface SpringConfig {
  stiffness: number;
  damping: number;
  mass: number;
}

/**
 * A tiny spring driver that writes values outside React's render loop.
 *
 * Used for the shared navigation glider: because the physics state lives in a
 * ref, an interrupted animation simply retargets from wherever it currently
 * is — no reset, no queue, no extra re-render.
 */
export function useSpring(
  onFrame: (value: number, velocity: number) => void,
  config: SpringConfig = MOTION.navSpring,
) {
  const frame = useRef(onFrame);
  frame.current = onFrame;

  const cfg = useRef(config);
  cfg.current = config;

  const state = useRef({ x: 0, v: 0, target: 0, raf: 0, last: 0, active: false });
  const mounted = useRef(true);

  const tick = useCallback((now: number) => {
    const s = state.current;
    const { stiffness, damping, mass } = cfg.current;
    const dt = Math.min((now - s.last) / 1000, 1 / 30);
    s.last = now;

    // semi-implicit Euler — stable for the stiffness values we use
    const accel = (-stiffness * (s.x - s.target) - damping * s.v) / mass;
    s.v += accel * dt;
    s.x += s.v * dt;

    if (Math.abs(s.x - s.target) < 0.2 && Math.abs(s.v) < 2) {
      s.x = s.target;
      s.v = 0;
      s.active = false;
      frame.current(s.x, 0);
      return;
    }

    frame.current(s.x, s.v);
    s.raf = requestAnimationFrame(tick);
  }, []);

  const setTarget = useCallback(
    (target: number, immediate = false) => {
      const s = state.current;
      if (!Number.isFinite(target)) return;

      if (immediate) {
        cancelAnimationFrame(s.raf);
        s.x = target;
        s.v = 0;
        s.target = target;
        s.active = false;
        frame.current(target, 0);
        return;
      }

      s.target = target;
      if (s.active) return; // already animating — just retarget
      s.active = true;
      s.last = performance.now();
      s.raf = requestAnimationFrame(tick);
    },
    [tick],
  );

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      cancelAnimationFrame(state.current.raf);
    };
  }, []);

  return setTarget;
}
