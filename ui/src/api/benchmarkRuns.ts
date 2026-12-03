import { fetchJSON } from "./client";

export const QUICK_RUN_BENCHMARK = "mmlu-pro";

export type ExperimentJob =
  | { status: "pending" | "running"; message?: string }
  | { status: "done"; experiment_id: string }
  | { status: "error"; message: string; experiment_id?: string };

export function startBenchmarkRun(): Promise<{ job_id: string }> {
  return fetchJSON("/v1/a2e/run-experiment", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ dataset: QUICK_RUN_BENCHMARK, agent: "agno", n: 1 }),
  });
}

export function getBenchmarkRun(jobId: string, signal: AbortSignal): Promise<ExperimentJob> {
  return fetchJSON(`/v1/a2e/jobs/${encodeURIComponent(jobId)}`, { signal });
}
