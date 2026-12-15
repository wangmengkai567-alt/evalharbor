import { apiBase, fetchJSON, readJSON } from "./client";
import type { ExperimentContext, ExperimentRecord, ExperimentSummary } from "./types";
import { getTraceSpans } from "./spans";
import {
  dbAgentFrameworksFromMetadata,
  dbAgentNamesFromMetadata,
  dbModelNamesFromMetadata,
  dbModelNamesFromRecords,
  dbModelNamesFromSpans,
  uniqStrings,
} from "../utils/dbIdentity";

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

interface DatasetDetail {
  name?: string;
  description?: string;
}

function uniq(xs: (string | undefined | null)[]): string[] {
  const out: string[] = [];
  for (const x of xs) {
    if (!x) continue;
    if (!out.includes(x)) out.push(x);
  }
  return out;
}

async function observedModelsFromTraceSpans(records: ExperimentRecord[], signal: AbortSignal): Promise<string[]> {
  const traceProjects = new Map<string, string>();
  for (const record of records) {
    if (record.trace_id && record.trace_project_name) {
      traceProjects.set(record.trace_id, record.trace_project_name);
      if (traceProjects.size === 6) break;
    }
  }
  const spanSets = await Promise.all(
    Array.from(traceProjects, ([traceId, projectName]) => getTraceSpans(projectName, traceId, signal).catch(() => [])),
  );
  return dbModelNamesFromSpans(spanSets.flat());
}

export async function getExperimentContext(
  exp: ExperimentSummary,
  records: ExperimentRecord[],
  signal: AbortSignal,
): Promise<ExperimentContext> {
  try {
    const dsRes = await fetchJSON<{ data: DatasetDetail }>(
      `/v1/datasets/${encodeURIComponent(exp.dataset_id)}`, { signal },
    );
    const domains: string[] = [];
    const expectedActions: string[] = [];
    const expectedOutputs: string[] = [];
    for (const rec of records) {
      const meta = rec.metadata ?? {};
      if (meta.domain) domains.push(String(meta.domain));
      const ref = rec.reference_output ?? {};
      if (Array.isArray(ref.expected_actions)) {
        for (const a of ref.expected_actions) {
          expectedActions.push(typeof a === "string" ? a : String((a as { name?: string }).name ?? a));
        }
      }
      if (Array.isArray(ref.expected_outputs)) {
        expectedOutputs.push(...ref.expected_outputs.map(String));
      }
    }
    const latencies = records.map((r) => r.latency_ms).filter((x): x is number => typeof x === "number");
    const metadataModels = dbModelNamesFromMetadata(exp.metadata);
    const recordModels = dbModelNamesFromRecords(records);
    const spanModels =
      metadataModels.length || recordModels.length
        ? []
        : await observedModelsFromTraceSpans(records, signal);
    const modelNames = uniqStrings([...metadataModels, ...recordModels, ...spanModels]);
    return {
      available: true,
      experiment: {
        id: exp.id,
        name: exp.name,
        project_name: exp.project_name,
        created_at: exp.created_at,
        metadata: exp.metadata,
      },
      dataset: { name: dsRes.data.name, description: dsRes.data.description },
      runs: {
        runs: exp.result_summary.recorded,
        ok_runs: exp.result_summary.succeeded,
        avg_latency_ms: latencies.length
          ? latencies.reduce((s, x) => s + x, 0) / latencies.length
          : undefined,
      },
      inputs: {
        domains: uniq(domains),
        expected_actions: uniq(expectedActions),
        expected_outputs: uniq(expectedOutputs),
      },
      agent: {
        names: dbAgentNamesFromMetadata(exp.metadata),
        frameworks: dbAgentFrameworksFromMetadata(exp.metadata),
      },
      models: modelNames.length
        ? {
            task: modelNames.map((name) => ({ name })),
            observed: modelNames,
          }
        : undefined,
    };
  } catch {
    signal.throwIfAborted();
    return { available: false };
  }
}
