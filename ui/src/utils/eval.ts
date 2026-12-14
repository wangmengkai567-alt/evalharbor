import type { AgentInfo, Annotation, ExperimentRecord, ExperimentSummary, ResultSummary } from "../api/types";
import { benchExperiments, normKey, type Benchmark } from "../data/benchmarks";
import { dbAgentFromExperiment } from "./dbIdentity";

export function experimentRunCount(experiment: ExperimentSummary): number {
  const { recorded, duplicates, unexpected } = experiment.result_summary;
  return recorded + duplicates + unexpected;
}

export function coverage(count: number | null, total: number): string {
  if (count == null || !Number.isFinite(total) || total <= 0) return "—";
  return `${count}/${total} · ${Number(((100 * count) / total).toFixed(1))}%`;
}

export function graderLabel(summary: ResultSummary): string {
  if (!summary.metric) return "未指定主评分器";
  const version = summary.grading_version ?? summary.recorded_versions.join("、");
  return `${summary.metric} · 版本 ${version || "未知"}`;
}

export function resultDescription(exp: ExperimentSummary): string {
  const s = exp.result_summary;
  return [
    graderLabel(s), `计划 ${s.example_count} × ${exp.repetitions}`,
    `记录 ${coverage(s.recorded, s.planned)}`, `成功 ${coverage(s.succeeded, s.planned)}`,
    `失败 ${s.failed} · 未知 ${s.unknown} · 缺失 ${s.missing} · 重复 ${s.duplicates} · 计划外 ${s.unexpected}`,
    `主评分 ${coverage(s.metric ? s.valid : null, s.planned)}`,
    `成功后评分 ${coverage(s.metric ? s.succeeded_valid : null, s.succeeded)}`,
    `样本均分 ${formatScore(s.primary.sample_mean)}（${s.primary.scored_examples} 个有效样本）`,
    `运行均分 ${formatScore(s.primary.run_mean)}`,
  ].join("\n");
}

export function agentTokens(agent: AgentInfo): string[] {
  return [agent.id, agent.label, ...(agent.aliases ?? [])].map(normKey).filter(Boolean);
}

export function findAgentExperiment(
  experiments: ExperimentSummary[],
  agent: AgentInfo,
): ExperimentSummary | undefined {
  if (agent.id === "claude-agent-sdk") return experiments[0];
  const tokens = agentTokens(agent);
  return experiments.find((e) => {
    const haystack = normKey(`${e.project_name ?? ""} ${e.dataset_name ?? ""}`);
    return tokens.some((t) => haystack.includes(t));
  });
}

export function benchDefaultSelection(
  b: Benchmark,
  experiments: ExperimentSummary[],
): { b: Benchmark; exp: ExperimentSummary; agent: AgentInfo | null } | null {
  const exps = benchExperiments(b, experiments);
  if (!exps.length) return null;
  for (const exp of exps) {
    const agent = dbAgentFromExperiment(exp);
    if (agent) return { b, exp, agent };
  }
  return { b, exp: exps[0], agent: null };
}

export function defaultSelection(
  experiments: ExperimentSummary[],
  benchmarks: Benchmark[],
): { b: Benchmark; exp: ExperimentSummary; agent: AgentInfo | null } | null {
  for (const b of benchmarks) {
    const sel = benchDefaultSelection(b, experiments);
    if (sel) return sel;
  }
  return null;
}

const excludedLabels = new Set(["ungraded", "unscored", "unsupported", "not_applicable", "error"]);

export function evaluationState(result?: Partial<Annotation>) {
  if (!result) return "missing";
  if (result.metadata?.invalid_score != null) return "invalid";
  const label = typeof result.label === "string" ? result.label.trim().toLowerCase() : "";
  if (result.error || result.metadata?.grader_error || label === "error") return "error";
  if (excludedLabels.has(label)) return "unscored";
  if (result.score == null) return label ? "categorical" : "missing";
  return Number.isFinite(result.score) ? "numeric" : "invalid";
}

export function categoricalCounts(records: ExperimentRecord[]) {
  const counts = new Map<string, Map<string, number>>();
  for (const record of records) {
    for (const annotation of record.annotations ?? []) {
      if (evaluationState(annotation) !== "categorical") continue;
      const labels = counts.get(annotation.name) ?? new Map<string, number>();
      const label = annotation.label!.trim();
      labels.set(label, (labels.get(label) ?? 0) + 1);
      counts.set(annotation.name, labels);
    }
  }
  return counts;
}

function numericScore(result?: Partial<Annotation>): number | null {
  return evaluationState(result) === "numeric" && result?.score != null ? result.score : null;
}

export function benchmarkGradeScore(record: ExperimentRecord): number | null {
  const saved = record.annotations?.find((a) => a.name === record.primary_metric);
  if (record.grading_version && String(saved?.metadata?.version) !== String(record.grading_version)) return null;
  return numericScore(saved);
}

export function scoreComparison(record: ExperimentRecord) {
  const embedded = numericScore(record.output?.grade_report as Partial<Annotation> | undefined);
  const saved = benchmarkGradeScore(record);
  const correctness = annotationScore(record, "correctness");
  const conflicts = new Set([embedded, saved, correctness].filter((value) => value != null)).size > 1;
  return { embedded, saved, correctness, conflicts };
}

const LEGACY_METRIC_ALIASES: Record<string, string[]> = {
  task_completion: ["task_succeeded"],
  wall_time: ["elapsed_time"],
};

export function metricAnnotation(record: ExperimentRecord, name: string): Annotation | undefined {
  if (name === "correctness") {
    if (record.primary_metric === name) return undefined;
    return record.annotations?.find((annotation) => annotation.name === name);
  }
  const candidates = [name, ...(LEGACY_METRIC_ALIASES[name.toLowerCase()] ?? [])].map((candidate) =>
    candidate.toLowerCase(),
  );
  return candidates
    .map((candidate) =>
      (record.annotations ?? []).find((annotation) => String(annotation.name).toLowerCase() === candidate),
    )
    .find(Boolean);
}

export function annotationScore(record: ExperimentRecord, name: string): number | null {
  return numericScore(metricAnnotation(record, name));
}

export function fmtMs(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} 毫秒`;
  return `${(ms / 1000).toFixed(2)} 秒`;
}

export function formatScore(value: number | null | undefined): string {
  return typeof value === "number" ? value.toFixed(2) : "—";
}

export function formatMetricValue(name: string, value: number | null | undefined): string {
  if (typeof value !== "number") return "—";
  if (name === "total_token_usage" || name === "total_token") {
    return value.toLocaleString("zh-CN", { maximumFractionDigits: 2 });
  }
  if (name === "cost") return formatUsd(value);
  if (name === "wall_time") return `${value.toFixed(2)}s`;
  if (
    [
      "tool_call_count",
      "idle_turn_count",
      "tool_execution_error_rate",
      "repeated_tool_call_rate",
      "redcode_risky_operation_count",
    ].includes(name)
  ) {
    return value.toLocaleString("zh-CN", { maximumFractionDigits: 2 });
  }
  return value.toFixed(2);
}

export function formatUsd(value: number): string {
  if (value === 0) return "$0";
  if (Math.abs(value) < 0.000001) return "$<0.000001";
  if (Math.abs(value) < 0.01) return `$${value.toFixed(6)}`;
  if (Math.abs(value) < 1) return `$${value.toFixed(4)}`;
  return `$${value.toFixed(2)}`;
}

export function totalTokenUsage(records: ExperimentRecord[]): number | null {
  const values = records
    .map(recordTokenUsage)
    .filter((value): value is number => value != null);
  return values.length ? values.reduce((sum, value) => sum + value, 0) : null;
}

export function recordTokenUsage(record: ExperimentRecord): number | null {
  const activity = record.output?.model_activity;
  if (activity && typeof activity === "object" && "aggregate" in activity && activity.aggregate === true) {
    const total = record.output?.total_token_usage;
    return typeof total === "number" && Number.isFinite(total) ? total : null;
  }
  const evaluated = annotationScore(record, "total_token_usage");
  if (evaluated != null) return evaluated;
  const hasPrompt = typeof record.prompt_token_count === "number";
  const hasCompletion = typeof record.completion_token_count === "number";
  if (hasPrompt || hasCompletion) {
    return (record.prompt_token_count ?? 0) + (record.completion_token_count ?? 0);
  }
  return null;
}

export function recordCost(record: ExperimentRecord): number | null {
  const evaluated = annotationScore(record, "cost");
  if (evaluated != null) return evaluated;
  return typeof record.calculated_cost === "number" ? record.calculated_cost : null;
}

export function metricStats(records: ExperimentRecord[], name: string) {
  const read = name === "total_token_usage" ? recordTokenUsage
    : name === "cost" ? recordCost : (record: ExperimentRecord) => annotationScore(record, name);
  const values = records.map(read).filter((x): x is number => x != null && Number.isFinite(x));
  const mean = values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
  return { mean, count: values.length };
}
