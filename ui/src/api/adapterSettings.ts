import { fetchJSON } from "./client";
import type { AgentProject } from "./generatedDatasets";

export const connectionLabels = {
  http: "HTTP 接口",
  python: "本地 Python 函数",
  command: "本地命令",
  knowledge_base: "知识库接口",
};

export type AgentConnection =
  | { kind: "http"; url: string }
  | { kind: "python"; workdir: string; script: string; function: string }
  | { kind: "command"; workdir: string; argv: string[] }
  | { kind: "knowledge_base"; knowledge_base_ids: number[] };

export interface AgentChoice {
  id: string;
  version: number;
}

export interface AdapterSettings extends AgentChoice {
  label: string;
  enabled: boolean;
  project: AgentProject | null;
  kind: AgentConnection["kind"];
  dataset: { dataset_id: string; version_id: string; name: string } | null;
  connection?: AgentConnection;
  has_token?: boolean;
}

interface AdapterList {
  admin: boolean;
  key_storage_ready: boolean;
  local_runner_ready: boolean;
  adapters: AdapterSettings[];
}

const path = "/v1/a2e/adapter-settings";

export function listAdapterSettings(signal: AbortSignal) {
  return fetchJSON<AdapterList>(path, { signal });
}

export function saveAdapter(
  { id, version, ...settings }: AgentChoice & {
    label: string;
    enabled: boolean;
    project: AgentProject;
    connection: AgentConnection;
    access_token?: string | null;
  },
) {
  return fetchJSON<AdapterSettings>(id ? path + "/" + encodeURIComponent(id) : path, {
    method: id ? "PUT" : "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...settings, version: id ? version : undefined,
    }),
  });
}

export function assignAdapterDataset({ id, version }: AgentChoice, dataset_id: string, version_id: string) {
  return fetchJSON<AdapterSettings>(`${path}/${encodeURIComponent(id)}/dataset`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ version, dataset_id, version_id }),
  });
}
