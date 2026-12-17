import { apiBase, fetchJSON, readJSON } from "./client";
import type { ExperimentRecord, ExperimentSummary } from "./types";

export interface DatasetSummary {
  created_at?: string;
  id: string;
  name?: string;
  metadata?: Record<string, unknown>;
}

export interface WorkspaceData {
  datasets: DatasetSummary[];
  experiments: ExperimentSummary[];
}

type ExperimentRow = Omit<ExperimentSummary, "dataset_name">;

export async function listWorkspaceData(signal: AbortSignal, etag?: string) {
  const headers = new Headers({ Accept: "application/json" });
  if (etag) headers.set("If-None-Match", etag);
  const response = await fetch(`${apiBase()}/v1/a2e/workspace`, { headers, signal, cache: "no-store" });
  if (response.status === 304) return null;

  const { datasets, experiments } = await readJSON<{
    datasets: DatasetSummary[];
    experiments: ExperimentRow[];
  }>(response);
  const names = new Map(datasets.map((ds) => [ds.id, ds.name]));
  const rows = experiments.map((exp) => ({
    ...exp, dataset_name: names.get(exp.dataset_id) ?? exp.dataset_id,
  }));
  rows.sort((a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")));
  return { data: { datasets, experiments: rows }, etag: response.headers.get("ETag") ?? undefined };
}

export async function getExperimentJson(experimentId: string, signal?: AbortSignal): Promise<ExperimentRecord[]> {
  const data = await fetchJSON<ExperimentRecord[] | { data?: ExperimentRecord[] }>(
    `/v1/experiments/${encodeURIComponent(experimentId)}/json`,
    { signal },
  );
  if (Array.isArray(data)) return data;
  return data.data ?? [];
}

export interface ComparisonSample {
  example_id: string;
  task_id: string | null;
  fingerprint: string | null;
}

export interface ComparisonData {
  revision: string;
  samples: ComparisonSample[];
  records: ExperimentRecord[];
}

export function getComparisonData(experimentId: string, signal: AbortSignal) {
  return fetchJSON<ComparisonData>(
    `/v1/experiments/${encodeURIComponent(experimentId)}/json?comparison=true`,
    { signal, cache: "no-store" },
  );
}
