import type { AgentInfo, ExperimentRecord, ExperimentSummary } from "../api/types";

const AGENT_KEYS = ["agent", "agent_name", "agent_id", "harness", "agent_framework", "framework", "sdk"] as const;
const TESTED_AGENT_MODEL_KEYS = [
  "agent_model",
  "agent_model_name",
  "tested_agent_model",
  "tested_model",
  "target_model",
  "subject_model",
  "task_model",
  "answer_model",
  "completion_model",
  "chat_model",
  "model",
  "model_name",
] as const;

function normId(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

const AGENT_DISPLAY_NAMES: Record<string, string> = {
  "langgraph": "图式编排",
  "langchain": "链式编排",
  "crewai": "多角色智能体协作",
  "autogen-agentchat": "多智能体对话",
  "autogen": "多智能体对话",
  "google-adk": "谷歌智能体开发套件",
  "openai-agents": "开放人工智能智能体套件",
  "claude-sdk": "克劳德智能体开发套件",
  "claude-agent-sdk": "克劳德智能体开发套件",
  "agno": "轻量智能体框架",
  "llama-index": "知识检索框架",
  "smolagents": "精简代码智能体",
};

export function agentDisplayName(value: string): string {
  return AGENT_DISPLAY_NAMES[normId(value)] ?? value;
}

function cleanString(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return "";
}

export function dbAgentFromExperiment(exp: ExperimentSummary): AgentInfo | null {
  const adapterId = cleanString(exp.metadata?.agent_adapter_id);
  const adapterName = cleanString(exp.metadata?.agent);
  if (adapterId && adapterName) return { id: adapterId, label: adapterName };
  for (const key of AGENT_KEYS) {
    const label = cleanString(exp.metadata?.[key]);
    if (label) return { id: normId(label) || label.toLocaleLowerCase(), label };
  }
  return null;
}

export function dbTestedAgentModelNamesForSelection(
  exp: ExperimentSummary | null,
  records: ExperimentRecord[],
): string[] {
  if (exp?.metadata?.agent_adapter_id) return [];
  const models = new Set<string>();
  function collect(fields?: Record<string, unknown>) {
    if (!fields) return;
    for (const key of TESTED_AGENT_MODEL_KEYS) {
      const name = cleanString(fields[key]);
      if (name) models.add(name);
    }
  }
  collect(exp?.metadata);
  for (const record of records) {
    collect(record.metadata);
    collect(record.output);
  }
  return [...models];
}
