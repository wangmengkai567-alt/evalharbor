import { fetchJSON } from "./client";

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

interface DatasetDraft {
  cases: GeneratedCase[];
  generator_model: string;
}

interface DatasetVersion {
  dataset_id: string;
  version_id: string;
}

export interface PublishedDataset extends DatasetVersion {
  name: string;
  project_name: string;
}

const PATH = "/v1/generated-datasets";

export function listGeneratedDatasets(signal: AbortSignal) {
  return fetchJSON<PublishedDataset[]>(PATH, { signal });
}

export function generateDatasetDraft(project: AgentProject, categories: CaseCategory[], count: number) {
  return fetchJSON<DatasetDraft>(`${PATH}/draft`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ project, categories, count }),
  });
}

export async function publishGeneratedDataset(name: string, project: AgentProject, draft: DatasetDraft) {
  const result = await fetchJSON<{ data: DatasetVersion }>(PATH, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, project, ...draft }),
  });
  return result.data;
}
