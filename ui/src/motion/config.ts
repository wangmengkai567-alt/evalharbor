export const MOTION = {
  /** spring for the shared navigation glider — slightly underdamped (ζ≈0.64)
      so it overshoots a touch and settles, which is what makes it feel elastic */
  navSpring: { stiffness: 620, damping: 32, mass: 1 },
  /** number ticker duration (ms) */
  ticker: 640,
} as const;

export const PARTICLE = {
  /** desktop particle budget; halves on small screens */
  count: 64,
  maxDpr: 2,
  /** pointer influence radius (px) */
  pointerRadius: 110,
} as const;
