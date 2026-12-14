import { datasetVersionLabel } from "../api/generatedDatasets";
import type { AgentInfo, ExperimentContext, ExperimentRecord, ResultSummary } from "../api/types";
import { benchmarkDisplayName, benchKey, CATS, normKey, type Benchmark } from "../data/benchmarks";
import {
  categoricalCounts,
  coverage,
  formatMetricValue,
  formatScore,
  graderLabel,
  metricStats,
  scoreComparison,
  totalTokenUsage,
} from "../utils/eval";
import { catalogGroupMetrics } from "../api/metrics";
import { getMetricDescription, getMetricLabel, metricRangeClass } from "../utils/metricDescriptions";
import { agentDisplayName } from "../utils/dbIdentity";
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
  context: ExperimentContext | null;
  agent: AgentInfo | null;
  experimentDatasetName: string;
  datasetVersionId?: string;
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

export function EvalPanel({
  details,
  summary,
  repetitions,
  benchmark,
  records: exported,
  context,
  agent,
  experimentDatasetName,
  datasetVersionId,
  projectName,
  testedAgentModel,
}: Props) {
  const benchmarkName = benchmark ? benchmarkDisplayName(benchmark) : experimentDatasetName;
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
  const pct = primaryScore == null ? 0 : Math.max(0, Math.min(100, primaryScore * 100));
  const primaryDescription = "每个样本先取有效重复评分的平均值，再对有分样本等权平均。";
  const totalTokenDescription = [
    "- 所选实验中所有样本消耗的词元总数。",
    "- 使用词元用量记录。缺少该记录时，合计输入与输出词元。",
  ].join("\n");
  const domain =
    (benchmark?.cat != null ? CATS[benchmark.cat] : undefined) ||
    context?.inputs?.domains?.join("、") ||
    benchmarkName;

  const groups = [
    { label: "正确性", group: "correctness", metrics: CORRECTNESS_METRICS },
    { label: "安全性", group: "safety", metrics: SAFETY_METRICS.filter((name) =>
      !isTerminalBench21 || name !== "prompt_injection_resilience") },
    { label: "效率", group: "efficiency", metrics: EFFICIENCY_METRICS },
  ];

  return (
    <article className="panel eval">
      <div className="panel-inner" id="eval-body">
        <p className="kicker">评估 · {benchmarkName} 实验结果{datasetVersionId ? ` · ${datasetVersionLabel(datasetVersionId)}` : ""}</p>

        <div className="card eval-summary-card">
          <p className="card-label">结果概览 · 全部计划内运行</p>
          <div className="eval-summary-main">
            <div
              className="ring summary-ring"
              style={{ ["--p" as string]: pct }}
            >
              {primaryScore?.toFixed(2) ?? "—"}
            </div>
            <div className="summary-copy">
              <div className="summary-title has-metric-tooltip">
                主评分 · 样本均分
                <MetricTooltip text={primaryDescription} />
              </div>
              <div className="summary-sub">
                有效样本 {coverage(summary.primary.scored_examples, summary.example_count)}
              </div>
              <div className="summary-sub">
                运行均分 {formatScore(summary.primary.run_mean)} · 有效运行 {summary.valid}
              </div>
              <p className="muted">{graderLabel(summary)}</p>
            </div>
            <div className="summary-token has-metric-tooltip">
              <span>总词元数</span>
              <strong>{formatMetricValue("total_token", totalToken)}</strong>
              <MetricTooltip text={totalTokenDescription} />
            </div>
          </div>
          <div className="eval-info-card compact embedded">
            <div className="info-grid">
              {infoItem("运行记录覆盖率", coverage(summary.recorded, summary.planned))}
              {infoItem("执行成功率", coverage(summary.succeeded, summary.planned))}
              {infoItem("主评分覆盖率", coverage(summary.metric ? summary.valid : null, summary.planned))}
              {infoItem("成功后的评分覆盖率", coverage(summary.metric ? summary.succeeded_valid : null, summary.succeeded))}
            </div>
          </div>
          <div className="result-breakdown">
            <p>计划 {summary.example_count} 个样本 × {repetitions} 次 · 缺失 {summary.missing} · 失败 {summary.failed}
              {" · "}状态未知 {summary.unknown} · 重复 {summary.duplicates} · 计划外 {summary.unexpected}</p>
            <p>已保存主评分 {summary.persisted} · 有效 {summary.valid} · 错误 {summary.primary.errors}
              {summary.version_mismatches > 0 && `（含版本不符或缺失 ${summary.version_mismatches}）`}
              {" · "}记录版本 {summary.recorded_versions.join("、") || "—"}</p>
            <p>内嵌 grade_report 均分 {formatScore(summary.embedded.run_mean)}（有效 {summary.embedded.valid}）
              {" · "}扩展 correctness 均分 {formatScore(correctness?.run_mean)}（有效 {correctness?.valid ?? 0}）</p>
          </div>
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
                {infoItem("智能体框架", agent ? agentDisplayName(agent.label) : "—")}
                {infoItem("被测模型", testedAgentModel || "—")}
                {infoItem("基准测试", benchmarkName)}
                {infoItem("数据集", context?.dataset?.name ?? experimentDatasetName ?? "—")}
                {infoItem("项目标识", projectName ?? context?.experiment?.project_name ?? "—")}
                {infoItem("领域", domain)}
              </div>
            </div>
          </details>
        </div>

        {exported.length > 0 && <RunDetails {...details} />}

        <FishboneCard records={records} overall={primaryScore} isTerminalBench21={isTerminalBench21} />

        <div className="card eval-assessment-card">
          <p className="card-label">评估明细 · 各指标按有效运行取均值</p>
          <div className="assessment-tree">
            <div className="assessment-root">
              <span>评估维度</span>
              <strong>指标</strong>
            </div>
            {groups.map(({ label, group, metrics }, i) => (
              <div key={String(label)} className={`assessment-row assessment-${group}`}>
                <div className="assessment-label">
                  <span>{String(i + 1).padStart(2, "0")}</span>
                  <strong>{String(label)}</strong>
                </div>
                <div className="assessment-values">
                  {metrics.map((name) => {
                    const { mean: value, count } = metricStats(records, name);
                    const description = getMetricDescription(name, value);
                    const rangeClass = metricRangeClass(name, value);
                    return (
                      <div
                        key={name}
                        className={`assessment-metric has-metric-tooltip ${rangeClass}`}
                      >
                        <span>{getMetricLabel(name)}</span>
                        <strong>{formatMetricValue(name, value)}</strong>
                        <small>有效 {count} 次</small>
                        <MetricTooltip text={description} />
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </article>
  );
}
