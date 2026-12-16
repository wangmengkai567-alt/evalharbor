import type { AutoEvaluation, ExtensionChoice } from "./evaluations";
import type { ProfileChoice, ProfileSnapshot } from "./modelProfiles";
import { fetchJSON } from "./client";

export const reasonLabels = {
  unregistered: "未注册",
  sandbox_required: "需要沙盒",
  incompatible: "框架不兼容",
  dependency_missing: "依赖缺失",
  data_missing: "数据缺失",
  unverified: "待验证",
  model_missing: "模型未配置",
};

export type Blocker = keyof typeof reasonLabels;

export interface BenchmarkCapability {
  domains: string[];
  task_filters: boolean;
  kind: string | null;
  grader: { id: string; version: string; official: boolean } | null;
  source: string | null;
  samples: number | null;
  missing: string[];
  combinations: Record<string, { verified: boolean; runnable: boolean; reasons: Blocker[] }>;
  available: string[];
}

export interface Capabilities {
  model_ready: boolean;
  agents: Record<string, { framework: string; missing: string[]; isolated: boolean }>;
  benchmarks: Record<string, BenchmarkCapability>;
  guidance: Record<Blocker, string>;
  options: Record<string, string[]>;
}

export function benchmarkStatus(row?: BenchmarkCapability): string {
  if (!row) return "状态待确认";
  if (row.available.length) return "可运行";
  const pairs = Object.values(row.combinations);
  const preferred = pairs.find((pair) => pair.verified) ?? pairs[0];
  return reasonLabels[preferred.reasons[0]];
}
export type BenchmarkRunStatus = "pending" | "running" | "done" | "error" | "interrupted" | "cancelling" | "cancelled";

export const outcomeLabels = {
  complete: "已完成",
  partial: "部分完成",
  grading_partial: "评分不完整",
  grading_failed: "评分失败",
  execution_failed: "执行失败",
  interrupted: "已中断",
  unknown: "完整性未知",
};

export interface BenchmarkRun {
  snapshot?: RunSnapshot | null;
  outcome?: keyof typeof outcomeLabels | null;
  summary?: {
    planned: number;
    recorded: number;
    succeeded: number;
    failed: number;
    unknown: number;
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

export type BudgetKey = "timeout" | "concurrency" | "max_turns" | "max_tokens" | "llm_timeout" | "run_deadline";
export type Budgets = Partial<Record<BudgetKey, number>>;

export interface RunSnapshot extends Budgets {
  extensions?: AutoEvaluation;
  agent: string;
  agent_adapter_id?: string;
  model?: string;
  model_profile?: ProfileSnapshot;
  judge_profile?: ProfileSnapshot;
  project_name?: string;
  project_source?: string;
  selected_n?: number;
  available_n?: number;
  sampling_strategy?: "random" | "all" | "replay";
  changes?: Record<string, [string | number, string | number]>;
  sample_task_ids?: string[];
  source_version?: string;
  operation?: string;
  seed_source?: string;
  sample_seed?: string | null;
  actual_version_id?: string;
  requested_dataset_version_id?: string;
  data_source?: string;
  primary_metric?: string;
  grading_version?: string;
  budget_sources?: Partial<Record<BudgetKey, string>>;
  domain?: string;
  task_ids?: string[];
  exclude_categories?: string[];
  judge_timeout?: number;
}

export interface RunPreview {
  idempotency_key: string;
  preview_id: string;
  snapshot: RunSnapshot;
}

export type BenchmarkRunRequest = { extensions?: ExtensionChoice } & (
  | (Budgets & {
      dataset: string; agent: string; n: number | "all"; model_profile: ProfileChoice;
      project_name?: string; sample_seed?: string; domain?: string;
      task_ids?: string[]; exclude_categories?: string[];
    })
  | { dataset: string; agent: string; n: "all"; version_id: string; model_profile?: ProfileChoice; judge_profile?: ProfileChoice });

export interface RunAgentOption {
  id: string;
  label: string;
  accepts_model?: boolean;
  enabled?: boolean;
}

export function benchmarkRunLabel(run: BenchmarkRun): string {
  if (run.status === "cancelling") return "取消中";
  if (run.status === "cancelled") return "已取消";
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
  return run.status === "pending" || run.status === "running" || run.status === "cancelling";
}

export function getCapabilities(signal: AbortSignal): Promise<Capabilities> {
  return fetchJSON("/v1/a2e/capabilities", { signal, cache: "no-store" });
}

export interface GeneratedRequirements {
  samples: number;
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

export function previewBenchmarkRun(request: BenchmarkRunRequest): Promise<RunPreview> {
  return fetchJSON("/v1/a2e/run-preview", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}

export function startBenchmarkRun(request: BenchmarkRunRequest, preview: RunPreview): Promise<BenchmarkRun> {
  return fetchJSON("/v1/a2e/run-experiment", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Idempotency-Key": preview.idempotency_key, "X-Run-Preview": preview.preview_id },
    body: JSON.stringify(request),
  });
}
