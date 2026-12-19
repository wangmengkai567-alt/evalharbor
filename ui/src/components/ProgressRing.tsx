import type { ReactNode } from "react";

export function ProgressRing({ className, percent, children }: { className: string; percent: number; children: ReactNode }) {
  return (
    <div className={className}>
      <svg className="progress-ring-track" viewBox="0 0 100 100" aria-hidden="true">
        <circle cx="50" cy="50" r="43" stroke="var(--hair)" />
        <circle cx="50" cy="50" r="43" pathLength={100} stroke="var(--accent)"
          strokeDasharray={100} strokeDashoffset={100 - percent} transform="rotate(-90 50 50)" />
      </svg>
      {children}
    </div>
  );
}
