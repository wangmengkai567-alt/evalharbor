import { useCallback, useEffect, useMemo } from "react";
import type { ExperimentRecord } from "../api/types";
import { isResultPage, type Navigate, type RunQuery, type WorkspacePage } from "../navigation";
import { describeRun, matchesTarget, runTarget, visibleRuns, type RunRow } from "../utils/runs";

export function useRunSelection(
  page: WorkspacePage | null,
  requestedId: string | null,
  experimentId: string | undefined,
  runQuery: RunQuery,
  records: ExperimentRecord[],
  navigate: Navigate,
) {
  const { target, order, filter, threshold } = runQuery;
  const rows = useMemo(() => records.map(describeRun), [records]);
  const visible = useMemo(() => visibleRuns(rows, filter, order, threshold), [rows, filter, order, threshold]);
  const requested = target ? rows.find(({ record }) => matchesTarget(record, target)) : undefined;
  const selected = requested && visible.includes(requested) ? requested : null;
  const targetState: "hidden" | "missing" | null = !target || selected ? null : requested ? "hidden" : "missing";

  const selectRun = useCallback((row: RunRow, replace = false) => {
    navigate("trace", row.record.experiment_id, { target: runTarget(row.record), replace });
  }, [navigate]);

  function viewTrace(row: RunRow) {
    // Restore the same row when the user returns to the analysis entry.
    navigate("evaluation", row.record.experiment_id, { target: runTarget(row.record), replace: true });
    selectRun(row);
  }

  useEffect(() => {
    if (!isResultPage(page) || !experimentId) return;
    if (page === "trace" && !target && visible.length) selectRun(visible[0], true);
    else if (!requestedId) navigate(page, experimentId, { replace: true });
  }, [page, requestedId, experimentId, target, visible, selectRun, navigate]);

  useEffect(() => {
    if (page !== "trace" || !visible.length) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || document.querySelector("dialog[open]")) return;
      if (e.target instanceof HTMLElement && e.target.closest("button, select, input, textarea, [contenteditable]")) return;
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      const index = selected ? visible.indexOf(selected) : e.key === "ArrowDown" ? -1 : visible.length;
      const next = visible[index + (e.key === "ArrowDown" ? 1 : -1)];
      if (next) selectRun(next);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [page, visible, selected, selectRun]);

  return { rows, visible, selected, targetState, selectRun, viewTrace };
}
