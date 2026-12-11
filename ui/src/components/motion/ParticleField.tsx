import { useEffect, useRef } from "react";
import { PARTICLE } from "../../motion/config";
import { useReducedMotion } from "../../hooks/useReducedMotion";

interface Props {
  count?: number;
  className?: string;
  /** pointer repulsion + parallax */
  interactive?: boolean;
}

type Kind = "drift" | "orbit" | "streak";

interface Particle {
  kind: Kind;
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
  alpha: number;
  phase: number;
  wobble: number;
  sprite: number;
  /** orbit only */
  radius: number;
  angle: number;
  speed: number;
  squash: number;
  /** streak only */
  life: number;
  maxLife: number;
}

const COLORS = ["91,140,255", "55,211,232", "139,109,240"];

function makeSprite(rgb: string): HTMLCanvasElement {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, `rgba(${rgb},1)`);
  g.addColorStop(0.2, `rgba(${rgb},0.62)`);
  g.addColorStop(1, `rgba(${rgb},0)`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return canvas;
}

/**
 * Canvas particle field. Real motion (no sprite sheet faking), capped DPR,
 * paused when scrolled out of view or when the tab is hidden.
 */
export function ParticleField({ count = PARTICLE.count, className, interactive = true }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const reduced = useReducedMotion();

  useEffect(() => {
    const canvas = canvasRef.current;
    const parent = canvas?.parentElement;
    const ctx = canvas?.getContext("2d", { alpha: true });
    if (!canvas || !parent || !ctx) return;

    const sprites = COLORS.map(makeSprite);
    const mouse = { x: -9999, y: -9999, active: false };
    let width = 0;
    let height = 0;
    let dpr = 1;
    let particles: Particle[] = [];
    let raf = 0;
    let last = performance.now();
    let visible = true;
    let running = false;

    const rand = (min: number, max: number) => min + Math.random() * (max - min);

    const seed = () => {
      const budget = width < 720 ? Math.round(count * 0.55) : count;
      const orbitCount = Math.round(budget * 0.26);
      const streakCount = Math.max(2, Math.round(budget * 0.05));
      const list: Particle[] = [];

      for (let i = 0; i < budget - orbitCount - streakCount; i += 1) {
        list.push({
          kind: "drift",
          x: rand(0, width),
          y: rand(0, height),
          r: rand(0.9, 2.4),
          vx: rand(-0.11, 0.11),
          vy: rand(-0.16, -0.03),
          alpha: rand(0.26, 0.68),
          phase: rand(0, Math.PI * 2),
          wobble: rand(0.3, 1.1),
          sprite: i % sprites.length,
          radius: 0,
          angle: 0,
          speed: 0,
          squash: 0.62,
          life: 0,
          maxLife: 0,
        });
      }

      const cx = width * 0.56;
      const cy = height * 0.5;
      for (let i = 0; i < orbitCount; i += 1) {
        list.push({
          kind: "orbit",
          x: cx,
          y: cy,
          r: rand(1, 2.6),
          vx: 0,
          vy: 0,
          alpha: rand(0.3, 0.72),
          phase: rand(0, Math.PI * 2),
          wobble: 0,
          sprite: i % sprites.length,
          radius: rand(0.16, 0.46) * Math.min(width, height) + 46,
          angle: rand(0, Math.PI * 2),
          speed: rand(0.06, 0.2) * (Math.random() > 0.5 ? 1 : -1),
          squash: rand(0.42, 0.72),
          life: 0,
          maxLife: 0,
        });
      }

      for (let i = 0; i < streakCount; i += 1) {
        list.push({
          kind: "streak",
          x: rand(0, width),
          y: rand(0, height),
          r: rand(0.9, 1.5),
          vx: rand(0.9, 1.7) * (Math.random() > 0.5 ? 1 : -1),
          vy: rand(-0.3, 0.3),
          alpha: 0,
          phase: 0,
          wobble: 0,
          sprite: i % sprites.length,
          radius: 0,
          angle: 0,
          speed: 0,
          squash: 0,
          life: 0,
          maxLife: rand(1.1, 2.1),
        });
      }

      particles = list;
    };

    const resize = () => {
      const rect = parent.getBoundingClientRect();
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      dpr = Math.min(window.devicePixelRatio || 1, PARTICLE.maxDpr);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      seed();
      if (reduced) drawStatic();
    };

    const drawStatic = () => {
      ctx.clearRect(0, 0, width, height);
      for (const p of particles) {
        const sprite = sprites[p.sprite];
        const size = p.r * 7.2;
        ctx.globalAlpha = p.alpha * 0.7;
        ctx.drawImage(sprite, p.x - size / 2, p.y - size / 2, size, size);
      }
      ctx.globalAlpha = 1;
    };

    const step = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      const time = now / 1000;
      ctx.clearRect(0, 0, width, height);
      // additive blending disappears on a near-white surface — composite normally
      ctx.globalCompositeOperation = "source-over";

      for (const p of particles) {
        if (p.kind === "orbit") {
          p.angle += p.speed * dt;
          p.x = width * 0.56 + Math.cos(p.angle) * p.radius;
          p.y = height * 0.5 + Math.sin(p.angle) * p.radius * p.squash;
        } else if (p.kind === "streak") {
          p.life += dt;
          if (p.life > p.maxLife) {
            p.life = 0;
            p.maxLife = rand(1.1, 2.4);
            p.x = rand(0, width);
            p.y = rand(0, height);
            p.vx = rand(0.9, 1.7) * (Math.random() > 0.5 ? 1 : -1);
            p.vy = rand(-0.3, 0.3);
          }
          const t = p.life / p.maxLife;
          p.alpha = Math.sin(t * Math.PI) * 0.8;
          p.x += p.vx;
          p.y += p.vy;
        } else {
          p.x += p.vx + Math.sin(time * p.wobble + p.phase) * 0.06;
          p.y += p.vy;
          if (p.y < -12) {
            p.y = height + 12;
            p.x = rand(0, width);
          }
          if (p.x < -12) p.x = width + 12;
          if (p.x > width + 12) p.x = -12;
        }

        if (interactive && mouse.active) {
          const dx = p.x - mouse.x;
          const dy = p.y - mouse.y;
          const dist2 = dx * dx + dy * dy;
          const range = PARTICLE.pointerRadius;
          if (dist2 < range * range && dist2 > 0.01) {
            const dist = Math.sqrt(dist2);
            const push = (1 - dist / range) * 0.9;
            p.x += (dx / dist) * push;
            p.y += (dy / dist) * push;
          }
        }

        const twinkle = 0.72 + Math.sin(time * 0.8 + p.phase) * 0.28;
        const alpha = p.alpha * twinkle;
        if (alpha <= 0.01) continue;

        if (p.kind === "streak") {
          ctx.globalAlpha = alpha * 0.38;
          ctx.strokeStyle = `rgba(${COLORS[p.sprite]},0.9)`;
          ctx.lineWidth = p.r;
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x - p.vx * 26, p.y - p.vy * 26);
          ctx.stroke();
        }

        const sprite = sprites[p.sprite];
        const size = p.r * 7.2;
        ctx.globalAlpha = alpha;
        ctx.drawImage(sprite, p.x - size / 2, p.y - size / 2, size, size);
      }

      ctx.globalAlpha = 1;
      raf = requestAnimationFrame(step);
    };

    const start = () => {
      if (running || reduced) return;
      running = true;
      last = performance.now();
      raf = requestAnimationFrame(step);
    };

    const stop = () => {
      running = false;
      cancelAnimationFrame(raf);
    };

    const onVisibility = () => {
      if (document.hidden) stop();
      else if (visible) start();
    };

    const onPointer = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      mouse.x = event.clientX - rect.left;
      mouse.y = event.clientY - rect.top;
      mouse.active = true;
    };
    const onLeave = () => {
      mouse.active = false;
    };

    const ro = new ResizeObserver(resize);
    ro.observe(parent);
    resize();

    const io = new IntersectionObserver(
      ([entry]) => {
        visible = entry.isIntersecting;
        if (visible) start();
        else stop();
      },
      { threshold: 0.05 },
    );
    io.observe(canvas);

    document.addEventListener("visibilitychange", onVisibility);
    if (interactive) {
      window.addEventListener("pointermove", onPointer, { passive: true });
      window.addEventListener("pointerleave", onLeave, { passive: true });
    }

    if (reduced) drawStatic();

    return () => {
      stop();
      ro.disconnect();
      io.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pointermove", onPointer);
      window.removeEventListener("pointerleave", onLeave);
    };
  }, [count, interactive, reduced]);

  return <canvas ref={canvasRef} className={`particle-field${className ? ` ${className}` : ""}`} aria-hidden="true" />;
}
