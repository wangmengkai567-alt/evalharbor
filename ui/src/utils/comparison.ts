import type { ComparisonData, ComparisonSample } from "../api/experiments";
import type { ExperimentRecord, ExperimentSummary } from "../api/types";
import { datasetVersionLabel } from "../api/generatedDatasets";
import { dbAgentFromExperiment, dbTestedAgentModelNamesForSelection } from "./dbIdentity";
import { coverage, formatMetricValue, recordCost, recordTokenUsage } from "./eval";
import { applyModelPricing } from "./pricing";
import { describeRun, type RunRow } from "./runs";

export const method = "主评分先按样本平均有效重复，再对样本等权平均。差值为本场减基准，仅使用所有选中实验均有有效分数、内容及规则可比的共有样本。缺失值不计零。";

function mean(values: number[]) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value : typeof value === "number" ? String(value) : "";
}

function profile(value: unknown) {
  if (!value || typeof value !== "object") return "";
  const fields = value as Record<string, unknown>;
  return [text(fields.name), text(fields.provider), text(fields.model),
    text(fields.version) && "v" + text(fields.version)].filter(Boolean).join(" · ");
}

function resource(records: ExperimentRecord[], total: number, metric: string, read: (r: ExperimentRecord) => number | null) {
  const values = records.map(read).filter((n): n is number => n != null && Number.isFinite(n));
  const sum = values.length ? values.reduce((a, b) => a + b, 0) : null;
  return `${formatMetricValue(metric, sum)}（${coverage(values.length, total)}）`;
}

export function scoreText(n: number | null) {
  return n == null ? "—" : n.toFixed(4);
}

export function deltaText(n: number | null) {
  return n != null && n > 0 ? "+" + scoreText(n) : scoreText(n);
}

interface SampleResult {
  sample: ComparisonSample;
  runs: RunRow[];
  score: number | null;
  issues: string[];
}

function prepare(exp: ExperimentSummary, data: ComparisonData, showModel: boolean) {
  const s = exp.result_summary;
  const meta = exp.metadata ?? {};
  const models = dbTestedAgentModelNamesForSelection(exp, data.records);
  const records = applyModelPricing(data.records.filter((r) => r.in_plan), models.length === 1 ? models[0] : undefined);
  const byExample = new Map<string, RunRow[]>();
  for (const record of records) {
    const runs = byExample.get(record.example_id) ?? [];
    runs.push(describeRun(record));
    byExample.set(record.example_id, runs);
  }
  const samples = new Map<string, SampleResult>();
  let duplicateIds = false;
  for (const sample of data.samples) {
    let id = sample.task_id?.trim() ? "task:" + sample.task_id : "example:" + sample.example_id;
    if (samples.has(id)) {
      duplicateIds = true;
      id = "duplicate:" + sample.task_id + " · " + sample.example_id;
    }
    const runs = byExample.get(sample.example_id) ?? [];
    const scores = runs.flatMap((run) => run.score == null ? [] : [run.score]);
    const issues = [];
    if (runs.length < exp.repetitions) issues.push(`缺少 ${exp.repetitions - runs.length} 次运行`);
    if (runs.some((r) => r.status.failed)) issues.push("执行失败");
    if (scores.length < runs.length) issues.push("存在无效或未评分运行");
    if (s.grading_version && runs.some(({ record }) => record.annotations?.some((a) =>
      a.name === s.metric && String(a.metadata?.version) !== s.grading_version))) issues.push("主评分版本不符");
    if (runs.some((r) => r.missingTrace)) issues.push("轨迹缺失");
    samples.set(id, { sample, runs, score: mean(scores), issues });
  }

  const version = s.grading_version ?? (s.recorded_versions.length === 1 ? s.recorded_versions[0] : null);
  const judge = [text(meta.judge_model), profile(meta.judge_profile)].filter(Boolean).join(" · ")
    || (meta.judge_model === null ? "未使用" : "未知");
  const judgeId = text((meta.judge_profile as { id?: unknown } | undefined)?.id);
  const budget = [
    ["并发", meta.concurrency, ""], ["任务超时", meta.timeout_seconds ?? meta.timeout, "s"],
    ["总截止", meta.run_deadline, "s"], ["最大轮次", meta.max_turns, ""],
    ["输出上限", meta.max_tokens, " Token"], ["调用超时", meta.llm_timeout, "s"],
    ["评分超时", meta.judge_timeout_seconds ?? meta.judge_timeout, "s"],
  ].map(([label, value, unit]) => `${label} ${text(value) ? text(value) + unit : "—"}`).join(" · ");
  const strategy = meta.sampling_strategy === "all" ? "全量" : meta.sampling_strategy === "random"
    ? "随机抽样" : meta.sampling_strategy === "replay" ? "重放指定样本" : text(meta.sampling_strategy);
  const scope = [`${s.example_count} 个样本 × ${exp.repetitions} 次`, strategy,
    text(meta.sample_seed) && "种子 " + text(meta.sample_seed), text(meta.domain)].filter(Boolean).join(" · ");
  const config = {
    "测试集": exp.dataset_name,
    "运行版本": exp.dataset_version_id ? datasetVersionLabel(exp.dataset_version_id) : "未知",
    "样本范围": scope,
    "框架或适配器": [dbAgentFromExperiment(exp)?.label, text(meta.agent_adapter_id)].filter(Boolean).join(" · ") || "未知",
    ...(showModel ? { "被测模型": meta.dataset_source === "generated" ? "—" : models.join("、") || "未知" } : {}),
    "预算": budget,
    "主指标": s.metric || "未知",
    "评分器版本": version ?? (s.recorded_versions.join("、") || "未知"),
    "主评分裁判": judge,
  };
  const stats = {
    "全量样本均分": scoreText(s.primary.sample_mean),
    "有效样本覆盖": coverage(s.primary.scored_examples, s.example_count),
    "有效主评分覆盖": coverage(s.valid, s.planned),
    "成本合计（含估算）": resource(records, s.planned, "cost", recordCost),
    "耗时合计": resource(records, s.planned, "wall_time", (r) => r.latency_ms == null ? null : r.latency_ms / 1000),
    "Token 合计": resource(records, s.planned, "total_token_usage", recordTokenUsage),
    "运行异常": `失败 ${s.failed} · 缺失 ${s.missing} · 重复 ${s.duplicates} · 计划外 ${s.unexpected}`,
    "评分异常": `错误 ${s.primary.errors} · 冲突 ${s.conflicts} · 版本异常 ${s.version_mismatches}`,
  };
  return { exp, samples, duplicateIds, config, stats, version, judgeKey: JSON.stringify([judge, judgeId]) };
}

export function compareExperiments(experiments: ExperimentSummary[], data: ComparisonData[]) {
  const showModel = experiments.some((exp) => exp.metadata?.dataset_source !== "generated");
  const columns = experiments.map((exp, i) => prepare(exp, data[i], showModel));
  const reasons: string[] = [];
  const summaries = experiments.map((exp) => exp.result_summary);
  if (summaries.some((s) => !s.metric) || new Set(summaries.map((s) => s.metric)).size !== 1)
    reasons.push("主指标不同或缺失");
  if (columns.some((col) => !col.version) || new Set(columns.map((col) => col.version)).size !== 1)
    reasons.push("评分器版本不同或无法确认");
  if (new Set(columns.map((col) => col.judgeKey)).size !== 1) reasons.push("主评分裁判配置不同");
  if (summaries.some((s) => s.duplicates)) reasons.push("存在重复运行记录");
  if (columns.some((col) => col.duplicateIds)) reasons.push("样本 ID 重复，无法唯一对齐");
  if (summaries.some((s) => s.recorded_versions.length > 1 && !s.grading_version)) reasons.push("同场主评分混用多个版本");
  if (experiments.some((exp) => !exp.dataset_version_id)) reasons.push("缺少数据集版本");
  const crossVersion = new Set(experiments.map((exp) => JSON.stringify([exp.dataset_id, exp.dataset_version_id]))).size > 1;
  const ids = new Set(columns.flatMap((col) => [...col.samples.keys()]));
  const rows = Array.from(ids, (id) => {
    const cells = columns.map((col) => col.samples.get(id));
    const common = cells.every((cell) => cell != null);
    const fingerprints = cells.map((cell) => cell?.sample.fingerprint);
    const exclusion = !common ? "部分实验缺少样本"
      : crossVersion && (!id.startsWith("task:") || fingerprints.some((value) => !value)) ? "跨版本证据不足"
      : crossVersion && new Set(fingerprints).size !== 1 ? "用例内容或规则不同"
      : reasons.length ? "评分口径或样本标识异常"
      : cells.some((cell) => cell?.score == null) ? "缺少有效主评分" : "";
    const deltas = cells.map((cell) => exclusion ? null : cell!.score! - cells[0]!.score!);
    const change = deltas.reduce<number>((max, d) => d == null ? max : Math.max(max, Math.abs(d)), -1);
    return { id, label: id.slice(id.indexOf(":") + 1), cells, common, exclusion, deltas, change };
  });
  const common = rows.filter((row) => row.common).length;
  const paired = rows.filter((row) => !row.exclusion);
  const results = columns.map((col, i) => {
    const pairedMean = mean(paired.map((row) => row.cells[i]!.score!));
    const delta = mean(paired.map((row) => row.deltas[i]!));
    const missing = rows.filter((row) => !row.cells[i]).length;
    return { ...col, pairedMean, delta, missing };
  });
  return { columns: results, rows, common, paired: paired.length, reasons, crossVersion };
}

export type Comparison = ReturnType<typeof compareExperiments>;
export type ComparisonRow = Comparison["rows"][number];

export function columnTitle(index: number) {
  return index === 0 ? "基准" : `对照 ${index}`;
}

export function comparisonTables(result: Comparison) {
  const configs = result.columns.map((col) => col.config);
  const statistics = result.columns.map((col, i) => ({
    ...col.stats,
    "缺失样本数": String(col.missing),
    "配对样本均分": scoreText(col.pairedMean),
    "相对基准差值": i === 0 ? "基准" : deltaText(col.delta),
  }));
  function matrix(columns: Record<string, string>[]) {
    return Object.keys(columns[0]).map((key) => [key, ...columns.map((col) => col[key])]);
  }
  return { config: matrix(configs), stats: matrix(statistics) };
}

export function rowIssues(row: ComparisonRow) {
  const issues = row.cells.flatMap((cell, i) => {
    const message = cell ? cell.issues.join("、") : "不在样本范围";
    return message ? [columnTitle(i) + " · " + message] : [];
  });
  if (row.exclusion) issues.unshift(row.exclusion);
  return issues.join(" / ");
}
