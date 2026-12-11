/* Shared motion + material constants.
 * Everything that both JS and CSS need to agree on lives here. */

export const MOTION = {
  /** spring for the shared navigation glider — slightly underdamped (ζ≈0.64)
      so it overshoots a touch and settles, which is what makes it feel elastic */
  navSpring: { stiffness: 620, damping: 32, mass: 1 },
  /** max squash applied to the glider while it travels */
  navStretch: 0.16,
  /** number ticker duration (ms) */
  ticker: 640,
  /** page transition (ms) — keep in sync with motion.css */
  page: 260,
} as const;

export const PARTICLE = {
  /** desktop particle budget; halves on small screens */
  count: 64,
  maxDpr: 2,
  /** pointer influence radius (px) */
  pointerRadius: 110,
  speed: 0.16,
} as const;

/** Brand light palette used by the aurora, particles and glass edges. */
export const PALETTE = {
  blue: "#5b8cff",
  cyan: "#37d3e8",
  violet: "#8b6df0",
  lilac: "#b79bff",
} as const;
