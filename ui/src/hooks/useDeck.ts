import { useEffect, useState } from "react";

const PANELS = ["任务", "轨迹", "评估", "生成测试集"] as const;

export function useDeck() {
  const [activePanel, setPanel] = useState(0);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented) return;
      if (event.target instanceof HTMLElement && event.target.closest("button, select, input, textarea, [contenteditable]")) return;
      const direction = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
      if (direction) setPanel((panel) => Math.max(0, Math.min(PANELS.length - 1, panel + direction)));
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return { activePanel, setPanel, panels: PANELS };
}
