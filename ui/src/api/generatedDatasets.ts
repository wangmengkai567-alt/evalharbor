import type { ProfileChoice } from "./modelProfiles";
import type { AgentChoice } from "./adapterSettings";
import { apiBase, fetchJSON } from "./client";

export const CASE_CATEGORIES = {
  normal: "常规任务",
  edge: "边界条件",
  tool_failure: "工具故障",
} as const;

export type CaseCategory = keyof typeof CASE_CATEGORIES;

export interface AgentProject {
  name: string;
  description: string;
  tools: { name: string; description: string }[];
  rules: string[];
}

export interface GeneratedCase {
  task_id: string;
  title: string;
  category: CaseCategory;
  instruction: string;
  initial_state: Record<string, unknown>;
  expected_answer: string;
  expected_state: Record<string, unknown>;
  answer_mode: "exact" | "rubric";
  grading_criteria: string;
  required_tools: string[];
  forbidden_tools: string[];
  rule_ids: number[];
}

export interface DatasetDraft {
  cases: GeneratedCase[];
  generator_model: string | null;
  generator_profile?: ProfileChoice;
}

interface DatasetVersion {
  dataset_id: string;
  version_id: string;
}

export interface PublishedDataset {
  dataset_id: string;
  latest_version_id: string;
  name: string;
  project_name: string;
  agent_id?: string | null;
}

const PATH = "/v1/generated-datasets";

export function listGeneratedDatasets(signal: AbortSignal) {
  return fetchJSON<PublishedDataset[]>(PATH, { signal });
}

export interface SavedDatasetVersion {
  version_id: string;
  created_at: string;
}

export async function listSavedDatasetVersions(datasetId: string, signal: AbortSignal) {
  const versions: SavedDatasetVersion[] = [];
  let cursor: string | null = null;
  do {
    const params = new URLSearchParams({ limit: "100" });
    if (cursor) params.set("cursor", cursor);
    const page: { data: SavedDatasetVersion[]; next_cursor: string | null } = await fetchJSON(
      `/v1/datasets/${encodeURIComponent(datasetId)}/versions?${params}`, { signal },
    );
    versions.push(...page.data);
    cursor = page.next_cursor;
  } while (cursor);
  return versions;
}

export function datasetVersionLabel(id: string): string {
  try {
    const decoded = atob(id).match(/^DatasetVersion:(\d+)$/)?.[1];
    if (decoded) return `版本 #${decoded}`;
  } catch {
    return `版本 ${id}`;
  }
  return `版本 ${id}`;
}

export function generateDatasetDraft(
  project: AgentProject, categories: CaseCategory[], count: number,
  generator_profile: ProfileChoice, agent?: AgentChoice,
) {
  return fetchJSON<DatasetDraft>(`${PATH}/draft`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ project, categories, count, generator_profile, agent }),
  });
}

export interface DatasetFile extends DatasetDraft {
  project: AgentProject;
}

export interface VersionDetail {
  draft: DatasetFile;
  added: string[];
  modified: string[];
  removed: string[];
}

function versionPath(datasetId: string, versionId: string) {
  return `${PATH}/${encodeURIComponent(datasetId)}/versions/${encodeURIComponent(versionId)}`;
}

export function readDatasetVersion(datasetId: string, versionId: string, signal: AbortSignal) {
  return fetchJSON<VersionDetail>(versionPath(datasetId, versionId), { signal });
}

export function exportUrl(datasetId: string, versionId: string, format: "json" | "jsonl") {
  return `${apiBase()}${versionPath(datasetId, versionId)}/export?format=${format}`;
}

export async function previewDatasetFile(file: File) {
  const format = file.name.split(".").pop()?.toLowerCase();
  if (format !== "json" && format !== "jsonl") throw new Error("请选择 JSON 或 JSONL 文件。");
  if (file.size > 2_000_000) throw new Error("文件大小不能超过 2 MB。");
  const content = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
  return fetchJSON<{ errors: string[]; draft: DatasetFile | null }>(`${PATH}/import-preview`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ format, content }),
  });
}

export async function publishGeneratedDataset(
  name: string, project: AgentProject, draft: DatasetDraft, target?: PublishedDataset, agent?: AgentChoice,
) {
  const url = target ? `${PATH}/${encodeURIComponent(target.dataset_id)}/versions` : PATH;
  const result = await fetchJSON<{ data: DatasetVersion }>(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...(target ? { latest_version_id: target.latest_version_id } : { name }),
      project, ...draft, agent,
    }),
  });
  return result.data;
}
