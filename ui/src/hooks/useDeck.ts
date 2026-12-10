import { useEffect } from "react";
import { WORKSPACE_PAGES, type Navigate, type WorkspacePage } from "../navigation";

export function useDeck(page: WorkspacePage | null, navigate: Navigate) {
  useEffect(() => {
    if (!page) return;

    function onKey(event: KeyboardEvent) {
      if (!page || event.defaultPrevented || document.querySelector("dialog[open]")) return;
      if (event.target instanceof HTMLElement && event.target.closest("a, button, select, input, textarea, [contenteditable]")) return;
      const direction = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
      if (!direction) return;
      const next = WORKSPACE_PAGES[WORKSPACE_PAGES.indexOf(page) + direction];
      if (next) navigate(next);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [page, navigate]);
}
