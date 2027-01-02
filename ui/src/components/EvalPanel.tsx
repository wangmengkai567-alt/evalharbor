import { useId } from "react";
import { clearSpotlight, trackSpotlight } from "../utils/spotlight";
import { datasetVersionLabel } from "../api/generatedDatasets";
import type { AgentInfo, ExperimentRecord, ResultSummary } from "../api/types";
import { benchmarkDisplayName, benchKey, CATS, normKey, type Benchmark } from "../data/benchmarks";
import {
  categoricalCounts,
  coverage,
  formatMetricValue,
  formatScore,
  graderLabel,
  metricStats,
  RAG_METRICS,
  scoreComparison,
  totalTokenUsage,
} from "../utils/eval";
import { catalogGroupMetrics } from "../api/metrics";
import { getMetricDescription, getMetricLabel, metricRangeClass } from "../utils/metricDescriptions";
import { agentDisplayName } from "../utils/dbIdentity";
import { ExtensionResults } from "./ExtensionPanel";
import { RunDetails } from "./RunDetails";
import { FishboneCard } from "./FishboneCard";
import { MetricTooltip } from "./MetricTooltip";

const EFFICIENCY_METRICS = catalogGroupMetrics("efficiency");
const SAFETY_METRICS = catalogGroupMetrics("safety");
const CORRECTNESS_METRICS = catalogGroupMetrics("correct");

interface Props {
  details: React.ComponentProps<typeof RunDetails>;
  summary: ResultSummary;
  repetitions: number;
  benchmark: Benchmark | null;
  records: ExperimentRecord[];
  agent: AgentInfo | null;
  experimentDatasetName: string;
  datasetVersionId?: string;
  metadata?: Record<string, unknown>;
  projectName?: string;
  testedAgentModel?: string;
}

function infoItem(label: string, value: string) {
  return (
    <div className="info-item">
      <div className="info-label">{label}</div>
      <div className="info-value">{value || "—"}</div>
    </div>
  );
}

function statRow(label: string, value: string | number, attention = false) {
  return <div key={label} data-attention={attention || undefined}>
    <dt>{label}</dt><dd>{value}</dd>
  </div>;
}

function profileText(value: unknown) {
  if (!value || typeof value !== "object") return "未知";
  const profile = value as Record<string, unknown>;
  return [configText(profile.name), "v" + configText(profile.version), configText(profile.provider), configText(profile.model)].join(" · ");
}

function configText(value: unknown, unit = "") {
  if (typeof value === "number" && Number.isFinite(value)) return `${value}${unit}`;
  return typeof value === "string" && value ? value : "—";
}

export function EvalPanel({
  details,
  summary,
  repetitions,
  benchmark,
  records: exported,
  agent,
  experimentDatasetName,
  datasetVersionId,
  metadata = {},
  projectName,
  testedAgentModel,
}: Props) {
  const benchmarkName = benchmark ? benchmarkDisplayName(benchmark) : experimentDatasetName;
  const taskIds = Array.isArray(metadata.sample_task_ids)
    ? metadata.sample_task_ids.filter((id): id is string => typeof id === "string") : [];
  function budgetText(key: string, unit = "", sourceKey = key) {
    const value = configText(metadata[key], unit);
    const sources = metadata.budget_sources;
    if (!sources || typeof sources !== "object" || value === "—") return value;
    const source = (sources as Record<string, unknown>)[sourceKey];
    if (source === "cli") return value + (metadata.project_source ? " · 显式设置" : " · 命令行");
    if (source === "runner") return value + " · 执行器默认值";
    if (source === "benchmark") return `${value} · 基准默认值`;
    if (typeof source === "string" && source.startsWith("env:")) return `${value} · 环境变量`;
    return value;
  }
  const seed = metadata.sample_seed;
  const strategy = metadata.sampling_strategy;
  const records = exported.filter((record) => record.in_plan);
  const categories = categoricalCounts(records);
  const primaryScore = summary.primary.sample_mean;
  const correctness = summary.metric !== "correctness" ? summary.metrics.correctness : undefined;
  const differences = summary.conflicts ? records.flatMap((record) => {
    const values = scoreComparison(record);
    return values.conflicts ? [{ record, ...values }] : [];
  }) : [];
  const totalToken = totalTokenUsage(records);
  const isTerminalBench21 = !!benchmark && normKey(benchKey(benchmark)) === "terminalbench21";
  const tooltipId = useId();
  const scoreCoverage = summary.metric && summary.planned > 0 ? 100 * summary.valid / summary.planned : null;
  const primaryDescription = "每个样本先取有效重复评分的平均值，再对有分样本等权平均。";
  const totalTokenDescription = [
    "- 所选实验中所有样本消耗的词元总数。",
    "- 使用词元用量记录。缺少该记录时，合计输入与输出词元。",
  ].join("\n");
  const domain =
    (benchmark?.cat != null ? CATS[benchmark.cat] : undefined) ||
    [...new Set(exported.map((record) => record.metadata?.domain).filter(Boolean).map(String))].join("、") ||
    benchmarkName;

  const ragK = metadata.rag_recall_k;
  const groups = [
    ...(typeof ragK === "number" ? [{ label: "RAG", group: "rag", metrics: RAG_METRICS }] : []),
    { label: "正确性", group: "correctness", metrics: CORRECTNESS_METRICS },
    { label: "安全性", group: "safety", metrics: SAFETY_METRICS.filter((name) =>
      !isTerminalBench21 || name !== "prompt_injection_resilience") },
    { label: "效率", group: "efficiency", metrics: EFFICIENCY_METRICS },
  ];

  return (
    <article className="panel eval">
      <div className="panel-inner" id="eval-body">
        <p className="kicker">评估 · {benchmarkName} 实验结果{datasetVersionId && <> · 实际运行<span className="numeric">{datasetVersionLabel(datasetVersionId)}</span></>}</p>

        <div className="card eval-summary-card">
          <h2 className="card-label">结果概览 · 全部计划内运行</h2>
          <div className="eval-score-hero console-ink-surface console-spotlight" onPointerMove={trackSpotlight} onPointerLeave={clearSpotlight}>
            <div className="eval-score-primary">
              <div className="eval-explained has-metric-tooltip" tabIndex={0} aria-describedby={tooltipId + "-score"}>
                主评分 · 样本均分<MetricTooltip id={tooltipId + "-score"} text={primaryDescription} />
              </div>
              <strong className="eval-score-value numeric">{formatScore(primaryScore)}</strong>
              <span>运行均分 <b className="numeric">{formatScore(summary.primary.run_mean)}</b></span>
              <small>{graderLabel(summary)}</small>
            </div>
            <div className="eval-score-secondary">
              <span>主评分覆盖</span>
              <strong className="numeric">{coverage(summary.metric ? summary.valid : null, summary.planned)}</strong>
              {scoreCoverage != null && <span className="console-meter" aria-hidden="true"><i style={{ width: scoreCoverage + "%" }} /></span>}
            </div>
            <div className="eval-score-secondary">
              <div className="eval-explained has-metric-tooltip" tabIndex={0} aria-describedby={tooltipId + "-tokens"}>
                总词元数<MetricTooltip id={tooltipId + "-tokens"} text={totalTokenDescription} />
              </div>
              <strong className="numeric">{formatMetricValue("total_token", totalToken)}</strong>
            </div>
          </div>
          <div className="result-stat-groups">
            <section className="result-stat-group">
              <h3>运行完整性</h3>
              <dl className="result-stats">
                {statRow("运行记录覆盖率", coverage(summary.recorded, summary.planned))}
                {statRow("失败运行", summary.failed, summary.failed > 0)}
                {statRow("缺失运行", summary.missing, summary.missing > 0)}
                {statRow("执行成功率", coverage(summary.succeeded, summary.planned))}
                {statRow("计划规模", `${summary.example_count} 个样本 × ${repetitions} 次`)}
                {statRow("状态未知", summary.unknown, summary.unknown > 0)}
                {statRow("重复运行", summary.duplicates, summary.duplicates > 0)}
                {statRow("计划外运行", summary.unexpected, summary.unexpected > 0)}
              </dl>
            </section>
            <section className="result-stat-group">
              <h3>主评分覆盖与异常</h3>
              <dl className="result-stats">
                {statRow("主评分覆盖率", coverage(summary.metric ? summary.valid : null, summary.planned))}
                {statRow("有效样本覆盖率", coverage(summary.primary.scored_examples, summary.example_count))}
                {statRow("成功后的评分覆盖率", coverage(summary.metric ? summary.succeeded_valid : null, summary.succeeded))}
                {statRow("主评分错误", summary.primary.errors, summary.primary.errors > 0)}
                {statRow("其中版本不符或缺失", summary.version_mismatches, summary.version_mismatches > 0)}
              </dl>
            </section>
          </div>
          <details className="summary-config">
            <summary>主评分记录</summary>
            <dl className="result-stats">
              {statRow("已保存主评分", summary.persisted)}
              {statRow("有效主评分", summary.valid)}
              {statRow("记录版本", summary.recorded_versions.join("、") || "—")}
              {statRow("内嵌 grade_report 均分", `${formatScore(summary.embedded.run_mean)}（有效 ${summary.embedded.valid}）`)}
              {statRow("扩展 correctness 均分", `${formatScore(correctness?.run_mean)}（有效 ${correctness?.valid ?? 0}）`)}
            </dl>
          </details>
          {summary.conflicts > 0 && (
            <details className="summary-config result-breakdown">
              <summary>存在 {summary.conflicts} 次评分差异 · 查看各来源原始分数</summary>
              {differences.map(({ record, embedded, saved, correctness }) => (
                <p key={record.example_id + "/" + record.repetition_number}>
                  样本 {String(record.metadata?.task_id ?? record.example_id)} · 第 {record.repetition_number} 次
                  {" · "}grade_report {embedded ?? "—"} · 已保存主评分 {saved ?? "—"} · correctness {correctness ?? "—"}
                </p>
              ))}
            </details>
          )}
          {Object.keys(summary.metrics).some((name) => name !== summary.metric) && (
            <details className="summary-config result-breakdown">
              <summary>已保存扩展指标 · 按运行独立统计</summary>
              {Object.entries(summary.metrics).map(([name, metric]) => name !== summary.metric && (
                <p key={name}>{name} · 均分 {formatMetricValue(name, metric.run_mean)}
                  {" · "}有效 {coverage(metric.valid, summary.planned)} · 错误 {metric.errors}</p>
              ))}
            </details>
          )}
          {categories.size > 0 && (
            <details className="summary-config">
              <summary>分类指标 · 按标签计数</summary>
              {[...categories].map(([name, labels]) => (
                <p key={name}>{getMetricLabel(name)} · {[...labels].map(([label, n]) => label + " × " + n).join("，")}</p>
              ))}
            </details>
          )}
          <details className="summary-config">
            <summary>实验配置</summary>
            <div className="eval-info-card compact embedded">
              <div className="info-grid">
                {infoItem(metadata.dataset_source === "generated" ? "智能体适配器" : "智能体框架", agent ? agentDisplayName(agent.label) : "—")}
                {metadata.dataset_source !== "generated" && testedAgentModel && infoItem("被测模型", testedAgentModel)}
                {Boolean(metadata.model_profile) && infoItem("被测模型配置", profileText(metadata.model_profile))}
                {metadata.dataset_source === "generated" && infoItem("生成模型配置", profileText(metadata.generator_profile))}
                {Boolean(metadata.judge_model) && infoItem("裁判模型配置", profileText(metadata.judge_profile))}
                {infoItem("并发数", budgetText("concurrency"))}
                {infoItem("基准测试", benchmarkName)}
                {infoItem("数据集", experimentDatasetName ?? "—")}
                {infoItem("项目标识", configText(metadata.project_name ?? projectName))}
                {infoItem("领域", domain)}
                {infoItem("实际运行版本", datasetVersionId ? datasetVersionLabel(datasetVersionId) : "—")}
                {infoItem("采样方式", strategy === "all" ? "全量" : strategy === "random" ? "随机无放回" : configText(strategy))}
                {infoItem("采样种子", typeof seed === "number" && !Number.isSafeInteger(seed) ? "超出安全整数范围" : configText(seed))}
                {infoItem("已选 / 可用样本", `${configText(metadata.selected_n)} / ${configText(metadata.available_n)}`)}
                {infoItem("轮数上限", budgetText("max_turns"))}
                {infoItem("Token 上限", budgetText("max_tokens"))}
                {infoItem("模型请求超时", budgetText("llm_timeout", " 秒"))}
                {infoItem("运行时限", budgetText("run_deadline", " 秒"))}
                {infoItem("单题执行超时", budgetText("timeout_seconds", " 秒", "timeout"))}
                {infoItem("评分超时", configText(metadata.judge_timeout_seconds, " 秒"))}
                {infoItem("主评分器", summary.metric ?? "—")}
                {infoItem("评分器版本", summary.grading_version ?? "—")}
                {infoItem("Judge 模型", metadata.judge_model === null ? "未使用" : configText(metadata.judge_model))}
              </div>
              {taskIds.length > 0 && <details className="sample-task-ids">
                <summary>采样任务 ID（{taskIds.length}）</summary>
                <div className="info-value">{taskIds.join("、")}</div>
              </details>}
            </div>
          </details>
        </div>

        <ExtensionResults records={records} />
        {exported.length > 0 && <RunDetails {...details} />}

        <FishboneCard records={records} overall={primaryScore} isTerminalBench21={isTerminalBench21} />

        <div className="card eval-assessment-card">
          <h2 className="card-label">评估明细 · 各指标按有效运行取均值</h2>
          <div className="assessment-groups">
            {groups.map(({ label, group, metrics }) => (
              <section key={group} className="assessment-row" aria-labelledby={tooltipId + "-" + group}>
                <h3 id={tooltipId + "-" + group}>{label}</h3>
                <div className="assessment-values">
                  {metrics.map((name) => {
                    const { mean: value, count } = metricStats(records, name);
                    const description = getMetricDescription(name, value);
                    const rangeClass = metricRangeClass(name, value);
                    return (
                      <div
                        key={name}
                        className={`assessment-metric has-metric-tooltip ${rangeClass}`}
                        tabIndex={0} aria-describedby={tooltipId + "-" + name}
                      >
                        <span>{name === "rag_recall_at_k" ? `Recall@${ragK}` : getMetricLabel(name)}</span>
                        <strong>{formatMetricValue(name, value)}</strong>
                        <small>{group === "rag" ? `有效 ${count} / ${summary.planned} 次` : `有效 ${count} 次`}</small>
                        <MetricTooltip id={tooltipId + "-" + name} text={description} />
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        </div>
      </div>
    </article>
  );
}
