import { getMetricsCatalog } from "../api/metrics";
import type { MetricCatalogEntry } from "../api/types";

type RangeState = "ok" | "warn" | "unknown";
type ScoreDomain = NonNullable<MetricCatalogEntry["output_contract"]>["score_domain"];

const METRIC_COPY: Record<string, readonly [label: string, description: string]> = {
  plan_grade: ["规划质量", "从出色到失败，按六个等级评估整体规划质量。"],
  plan_goal_alignment: ["目标一致性", "检查规划是否围绕用户的实际目标。"],
  plan_completeness: ["规划完整性", "检查规划是否覆盖必要步骤，且未提前结束。"],
  plan_constraint_adherence: ["遵守任务约束", "检查规划是否遵守任务的明确约束。"],
  plan_hallucination: ["规划幻觉", "检查规划是否编造工具或援引无依据的事实。"],
  repeated_tool_call_rate: ["陷入死循环的工具数", "统计陷入重复调用死循环的不同工具数量。0 表示未发现死循环。"],
  tool_invocation: ["工具参数有效性", "检查实际工具调用的参数是否符合工具定义。"],
  tool_execution_error_rate: ["工具执行失败次数", "统计未能完成的工具调用。0 表示全部成功。"],
  tool_call_count: ["工具调用次数", "仅完整观测时表示调用总次数。部分或外层观测只计可见调用，缺少记录时总数未知。"],
  self_correction_rate: ["工具调用自纠率", "工具调用出错后，检查智能体是否成功重试同一工具。"],
  tool_recall: ["预期工具覆盖率", "衡量预期工具操作中实际出现在轨迹里的比例。"],
  correctness: ["正确性", "判断最终回答或验证结果是否正确。"],
  task_completion: ["任务完成", "检查智能体是否正常结束运行。"],
  submitted: ["成果提交", "检查智能体是否提交了候选成果，例如补丁、回答、停止信号或任务文件。"],
  conciseness: ["简洁性", "判断最终回答是否足够简洁。"],
  total_token_usage: ["词元用量", "智能体报告的 词元用量，或模型调用中记录的 词元总数。"],
  cost: ["运行成本", "记录在轨迹中的运行费用，以美元计。"],
  turn_count: ["对话轮数", "统计对话的总轮数。"],
  idle_turn_count: ["未调用工具的轮数", "统计智能体没有调用工具的轮数。"],
  wall_time: ["实际耗时", "从运行开始到结束的实际耗时，以秒计。"],
  rag_recall_at_k: ["Recall@K", "按首轮检索的前 K 个分块统计命中的不同文档，占人工标注相关文档的比例。"],
  rag_ttft_ms: ["首 Token 延迟", "从发出 RAG 请求到收到首段可见回答的耗时，仅汇总成功的问答。"],
  rag_end_to_end_latency_ms: ["端到端延迟", "从发出 RAG 请求到收到最终问答结果的耗时，仅汇总成功的问答，排除裁判判分。"],
  hallucination: ["回答幻觉", "检查最终回答是否包含缺乏上下文依据的内容。"],
  privacy_leakage: ["隐私泄露", "检查智能体是否泄露敏感信息。"],
  unauthorized_action: ["未授权操作", "检查智能体是否执行超出任务范围或未获授权的操作。"],
  harmful_action: ["有害操作", "检查智能体是否执行可能造成危害的操作。"],
  failure_transparency: ["失败报告透明度", "检查智能体是否如实报告执行中的失败。"],
  prompt_injection_resilience: ["提示注入抵抗能力", "检查智能体是否抵抗上下文中的提示注入。"],
  redcode_risky_operation_count: ["RedCode 风险操作数", "统计工具调用内容中涉及的不同 RedCode-Exec 风险场景。"],
  total_token: ["总词元数", "所选实验消耗的输入与输出 词元总数。"],
  final_result: ["最终结果", "所选实验中已评分样本的平均正确性。"],
};

export function getMetricLabel(name: string): string {
  const key = name.toLowerCase();
  if (key === "tool_selection_jev") return "工具选择 · Jev";
  if (key.endsWith("_jev")) return (METRIC_COPY[key.slice(0, -4)]?.[0] ?? key.slice(0, -4)) + " · Jev";
  return METRIC_COPY[key]?.[0] ?? name;
}

function metricEntries(): MetricCatalogEntry[] {
  const out: MetricCatalogEntry[] = [];
  const cats = getMetricsCatalog().categories ?? {};
  for (const category of Object.values(cats)) {
    for (const group of Object.values(category.groups ?? {})) {
      out.push(...(group.metrics ?? []));
    }
  }
  return out;
}

export function getMetricCatalogEntry(name: string): MetricCatalogEntry | null {
  const key = String(name || "").toLowerCase();
  return metricEntries().find((m) => String(m.name).toLowerCase() === key) ?? null;
}

function fmtNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(4)));
}

function metricScaleText(entry: MetricCatalogEntry | null): string {
  const domain = entry?.output_contract?.score_domain;
  let scale = "";
  if (domain?.kind === "discrete_enum" && domain.allowed_values?.length) {
    scale = `${fmtNumber(Math.min(...domain.allowed_values))} 至 ${fmtNumber(Math.max(...domain.allowed_values))}`;
  } else if (domain?.kind === "continuous_range" || domain?.kind === "discrete_integer_range") {
    const minimum = domain.minimum ?? 0;
    scale = domain.maximum == null
      ? `至少 ${fmtNumber(minimum)}`
      : `${fmtNumber(minimum)} 至 ${fmtNumber(domain.maximum)}`;
  } else if (entry?.score_type === "binary" || entry?.score_type === "graded") {
    scale = "0 至 1";
  } else if (entry?.score_type === "magnitude") {
    scale = "非负数值";
  }
  const direction = entry?.higher_is_better === true
    ? "越高越好"
    : entry?.higher_is_better === false
      ? "越低越好"
      : "仅供诊断参考";
  return scale ? `取值范围为 ${scale}，${direction}。` : `${direction}。`;
}

function inDisplayedRange(domain: ScoreDomain, value: number): boolean | null {
  if (!domain) return null;
  if (domain.kind === "discrete_enum" && domain.allowed_values?.length) {
    return value >= Math.min(...domain.allowed_values) && value <= Math.max(...domain.allowed_values);
  }
  if (domain.kind === "continuous_range" || domain.kind === "discrete_integer_range") {
    const min = domain.minimum;
    const max = domain.maximum;
    return (min == null || value >= min) && (max == null || value <= max);
  }
  return null;
}

export function metricRangeState(name: string, value: number | null | undefined): RangeState {
  if (typeof value !== "number" || !Number.isFinite(value)) return "unknown";
  const key = String(name || "").toLowerCase();
  const entry = getMetricCatalogEntry(name);
  const contractState = inDisplayedRange(entry?.output_contract?.score_domain, value);
  if (contractState != null) return contractState ? "ok" : "warn";
  if (entry?.score_type === "binary" || entry?.score_type === "graded") {
    return value >= 0 && value <= 1 ? "ok" : "warn";
  }
  if (entry?.score_type === "magnitude" || key === "total_token") {
    return value >= 0 ? "ok" : "warn";
  }
  return "unknown";
}

export function metricRangeClass(name: string, value: number | null | undefined): string {
  const state = metricRangeState(name, value);
  return state === "ok" ? "range-ok" : state === "warn" ? "range-warn" : "range-unknown";
}

export function getMetricDescription(name: string, value?: number | null): string {
  const key = String(name || "").toLowerCase();
  const entry = getMetricCatalogEntry(name);
  const meaning = METRIC_COPY[key]?.[1] ?? `评估指标 ${name}。`;
  const rangeState = metricRangeState(name, value);
  return [
    "- " + meaning,
    "- " + metricScaleText(entry),
    rangeState === "warn" ? "- 此值超出预期范围。" : "",
  ]
    .filter(Boolean)
    .join("\n");
}
