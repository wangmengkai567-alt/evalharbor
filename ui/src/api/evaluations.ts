import { fetchJSON } from "./client";
import type { ProfileChoice, ProfileSnapshot } from "./modelProfiles";

export interface MetricCatalog {
  groups: Record<string, string[]>;
  companions: string[];
  jev_configured: boolean;
}

export interface ExtensionChoice {
  metrics: string[];
  judge_profile?: ProfileChoice;
}

export interface EvaluationRequest extends ExtensionChoice {
  force: boolean;
  retry_of?: string;
  confirm_partial?: boolean;
  confirm_overwrite?: boolean;
  preview_id?: string;
}

export interface MetricPlan {
  name: string;
  kind: "code" | "judge" | "jev";
  spans: boolean;
  blocked?: string;
  applicable: number;
  existing: number;
  overwrite: number;
  reasons: Record<string, number>;
}

export interface ExtensionInfo {
  metrics: MetricPlan[];
  judge?: ProfileSnapshot;
  jev_configured: boolean;
}

export interface AutoEvaluation extends ExtensionInfo {
  selection: ExtensionChoice;
  run_limit: number;
}

export interface EvaluationPreview extends ExtensionInfo {
  preview_id: string;
  planned: number;
  runs: number;
  expected: number;
  skipped: number;
  needs_judge: boolean;
  overwrite: number;
  partial: boolean;
  primary?: string;
}

interface Issue {
  run: number;
  repetition: number;
  name: string;
  reason: string;
}

export interface EvaluationJob {
  id: string;
  status: "running" | "done" | "error" | "interrupted" | "cancelling" | "cancelled";
  message: string;
  selection: EvaluationRequest & { primary?: boolean };
  progress: {
    preview?: EvaluationPreview;
    written: number;
    skipped: number;
    failed: number;
    errors: Issue[];
    unscored: number;
    notes: Issue[];
  };
}

export function catalog(signal: AbortSignal) {
  return fetchJSON<MetricCatalog>("/v1/a2e/metric-groups", { signal });
}

function path(id: string) {
  return "/v1/a2e/experiments/" + encodeURIComponent(id) + "/evaluations";
}

export function latest(id: string, signal: AbortSignal) {
  return fetchJSON<EvaluationJob | null>(path(id), { signal, cache: "no-store" });
}

function post<T>(url: string, choice: EvaluationRequest) {
  return fetchJSON<T>(url, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(choice),
  });
}

export const previewEvaluation = (id: string, choice: EvaluationRequest) =>
  post<EvaluationPreview>(path(id) + "/preview", choice);
export const startEvaluation = (id: string, choice: EvaluationRequest) =>
  post<EvaluationJob>(path(id), choice);
