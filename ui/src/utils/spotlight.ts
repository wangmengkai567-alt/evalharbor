import type { PointerEvent } from "react";

export function trackSpotlight({ currentTarget, clientX, clientY, pointerType }: PointerEvent<HTMLElement>) {
  const rect = currentTarget.getBoundingClientRect();
  const x = clientX - rect.left;
  const y = clientY - rect.top;
  currentTarget.style.setProperty("--spotlight-x", x + "px");
  currentTarget.style.setProperty("--spotlight-y", y + "px");
  currentTarget.dataset.pointer = pointerType;
  return { x, y };
}

export function clearSpotlight({ currentTarget }: PointerEvent<HTMLElement>) {
  delete currentTarget.dataset.pointer;
}
