import { fetchJSON } from "./client";

export type BenchmarkRunOptions = Record<string, string[]>;
export type BenchmarkRunStatus = "pending" | "running" | "done" | "error" | "interrupted";

export interface BenchmarkRun {
  id: string;
  dataset: string;
  version_id: string | null;
  agent: string;
  n: number | "all";
  created_at: string;
  status: BenchmarkRunStatus;
  message: string;
  experiment_id: string | null;
}

export type BenchmarkRunRequest =
  | { dataset: string; agent: string; n: number }
  | { dataset: string; agent: string; n: "all"; version_id: string };

export interface RunAgentOption {
  id: string;
  label: string;
}

export const benchmarkRunStatusLabels: Record<BenchmarkRunStatus, string> = {
  pending: "排队中",
  running: "运行中",
  done: "已完成",
  error: "失败",
  interrupted: "已中断",
};

export function isBenchmarkRunActive(run: BenchmarkRun): boolean {
  return run.status === "pending" || run.status === "running";
}

export function getBenchmarkRunOptions(signal: AbortSignal): Promise<BenchmarkRunOptions> {
  return fetchJSON("/v1/a2e/run-options", { signal });
}

export function listGeneratedAdapters(signal: AbortSignal): Promise<RunAgentOption[]> {
  return fetchJSON("/v1/a2e/generated-adapters", { signal });
}

export async function listBenchmarkRuns(signal: AbortSignal): Promise<BenchmarkRun[]> {
  const result = await fetchJSON<{ jobs: BenchmarkRun[] }>("/v1/a2e/jobs?limit=24", { signal });
  return result.jobs;
}

export function startBenchmarkRun(request: BenchmarkRunRequest, submissionId: string): Promise<BenchmarkRun> {
  return fetchJSON("/v1/a2e/run-experiment", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Idempotency-Key": submissionId },
    body: JSON.stringify(request),
  });
}
