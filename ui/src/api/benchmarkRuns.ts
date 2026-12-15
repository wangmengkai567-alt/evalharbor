import type { ProfileChoice, ProfileSnapshot } from "./modelProfiles";
import { fetchJSON } from "./client";

export type BenchmarkRunOptions = Record<string, string[]>;
export type BenchmarkRunStatus = "pending" | "running" | "done" | "error" | "interrupted";

const outcomeLabels = {
  complete: "已完成",
  partial: "部分完成",
  grading_partial: "评分不完整",
  grading_failed: "评分失败",
  execution_failed: "执行失败",
  interrupted: "已中断",
  unknown: "完整性未知",
};

export interface BenchmarkRun {
  snapshot?: { agent: string; model_profile?: ProfileSnapshot; judge_profile?: ProfileSnapshot } | null;
  outcome?: keyof typeof outcomeLabels | null;
  summary?: {
    planned: number;
    recorded: number;
    succeeded: number;
    missing: number;
    duplicates: number;
    unexpected: number;
    calculated: number;
    submitted: number;
    unconfirmed: number;
    persisted: number;
    valid: number;
    metric: string;
  } | null;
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
  | { dataset: string; agent: string; n: number; model_profile: ProfileChoice }
  | { dataset: string; agent: string; n: "all"; version_id: string; model_profile?: ProfileChoice; judge_profile?: ProfileChoice };

export interface RunAgentOption {
  id: string;
  label: string;
  accepts_model?: boolean;
  enabled?: boolean;
}

export function benchmarkRunLabel(run: BenchmarkRun): string {
  if (run.status === "pending") return "排队中";
  if (run.status === "running") return "运行中";
  if (run.status === "interrupted") return outcomeLabels.interrupted;
  if (run.status === "error" && (!run.outcome || run.outcome === "unknown")) return "失败 · 完整性未知";
  return outcomeLabels[run.outcome ?? "unknown"];
}

export function isBenchmarkRunComplete(run: BenchmarkRun): boolean {
  return run.status === "done" && run.outcome === "complete";
}

export function isBenchmarkRunActive(run: BenchmarkRun): boolean {
  return run.status === "pending" || run.status === "running";
}

export function getBenchmarkRunOptions(signal: AbortSignal): Promise<BenchmarkRunOptions> {
  return fetchJSON("/v1/a2e/run-options", { signal });
}

export interface GeneratedRequirements {
  needs_judge: boolean;
  generator_model: string;
}

export function getGeneratedRequirements(dataset: string, version: string, signal: AbortSignal) {
  const params = new URLSearchParams({ dataset, version });
  return fetchJSON<GeneratedRequirements>(`/v1/a2e/generated-run-requirements?${params}`, { signal });
}

export function listGeneratedAdapters(signal: AbortSignal, includeDisabled = false): Promise<RunAgentOption[]> {
  return fetchJSON("/v1/a2e/generated-adapters" + (includeDisabled ? "?include_disabled=true" : ""), { signal });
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
