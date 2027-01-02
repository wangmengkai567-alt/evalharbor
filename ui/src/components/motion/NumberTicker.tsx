import { useEffect, useRef, useState } from "react";
import { MOTION } from "../../motion/config";
import { useReducedMotion } from "../../hooks/useReducedMotion";

interface Props {
  value: number | string;
  className?: string;
  duration?: number;
  decimals?: number;
}

const easeOut = (t: number) => 1 - (1 - t) ** 3;

/**
 * Counts from the previous value to the new one when real data changes.
 * Deliberately does not react to hover or re-renders.
 */
export function NumberTicker({ value, className, duration = MOTION.ticker, decimals }: Props) {
  const reduced = useReducedMotion();
  const numeric = typeof value === "number" && Number.isFinite(value);
  const [shown, setShown] = useState(numeric ? value : 0);
  const current = useRef(shown);
  const raf = useRef(0);

  useEffect(() => {
    if (!numeric) return;
    const target = value as number;

    if (reduced) {
      current.current = target;
      setShown(target);
      return;
    }

    const from = current.current;
    if (from === target) {
      setShown(target);
      return;
    }

    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - start) / duration));
      const next = from + (target - from) * easeOut(t);
      current.current = next;
      setShown(next);
      if (t < 1) raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf.current);
  }, [value, numeric, duration, reduced]);

  if (!numeric) return <>{value}</>;

  const digits = decimals ?? 0;
  const text = digits > 0
    ? shown.toFixed(digits)
    : Math.round(shown).toLocaleString("zh-CN");

  return <span className={className}>{text}</span>;
}
