import { fetchJSON } from "./client";
import type { BenchmarkRun, RunSnapshot } from "./benchmarkRuns";
import type { EvaluationPreview } from "./evaluations";

export const statusLabels = {
  pending: "排队中", running: "运行中", cancelling: "取消中", cancelled: "已取消",
  done: "已完成", error: "异常", interrupted: "服务中断",
};

export interface Job extends BenchmarkRun {
  kind: "experiment" | "evaluation";
  parent_id?: string;
  primary_only?: boolean;
  planned?: number;
  integrity?: BenchmarkRun["outcome"];
  actual_version_id?: string;
  metrics?: string[];
  issues?: { run: number; name: string; reason: string }[];
  progress?: { written: number; skipped: number; failed: number; unscored: number };
}

export interface JobPage {
  jobs: Job[];
  total: number;
}

export const actions = {
  failed: "重试失败项", rerun: "重新运行", grade: "只补主评分", extension: "只补扩展评分",
};
export type Mode = keyof typeof actions;
export type Changes = Record<string, string | number>;
export interface RetryPreview {
  mode: Mode;
  preview_id: string;
  idempotency_key: string;
  snapshot?: RunSnapshot;
  grading?: EvaluationPreview;
}

const root = "/v1/a2e/jobs";
export function listJobs(page: number, kind: string, status: string, signal: AbortSignal) {
  const query = new URLSearchParams({ page: String(page), limit: "6" });
  if (kind) query.set("kind", kind);
  if (status) query.set("status", status);
  return fetchJSON<JobPage>(root + "?" + query, { signal, cache: "no-store" });
}

export const getJob = (id: string, signal: AbortSignal) =>
  fetchJSON<Job>(root + "/" + encodeURIComponent(id), { signal, cache: "no-store" });

export const cancelJob = (id: string) =>
  fetchJSON<Job>(root + "/" + encodeURIComponent(id) + "/cancel", { method: "POST" });

function post<T>(id: string, endpoint: string, data: object) {
  return fetchJSON<T>(root + "/" + encodeURIComponent(id) + endpoint, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
  });
}

export const previewRetry = (id: string, mode: Mode, changes: Changes) =>
  post<RetryPreview>(id, "/retry/preview", { mode, changes });

export const retryJob = (id: string, preview: RetryPreview, changes: Changes) =>
  post<Job>(id, "/retry", {
    mode: preview.mode, changes, preview_id: preview.preview_id, idempotency_key: preview.idempotency_key,
  });
