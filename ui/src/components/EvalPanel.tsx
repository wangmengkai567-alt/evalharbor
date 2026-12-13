import { datasetVersionLabel } from "../api/generatedDatasets";
import type { AgentInfo, ExperimentContext, ExperimentRecord } from "../api/types";
import { benchmarkDisplayName, benchKey, CATS, normKey, type Benchmark } from "../data/benchmarks";
import {
  annotationAverage,
  averageTokenUsage,
  averageRecordCost,
  benchmarkGradeScore,
  categoricalCounts,
  formatMetricValue,
  totalTokenUsage,
} from "../utils/eval";
import { catalogGroupMetrics } from "../api/metrics";
import { getMetricDescription, getMetricLabel, metricRangeClass } from "../utils/metricDescriptions";
import { agentDisplayName } from "../utils/dbIdentity";
import { FishboneCard } from "./FishboneCard";
import { MetricTooltip } from "./MetricTooltip";

const EFFICIENCY_METRICS = catalogGroupMetrics("efficiency");
const SAFETY_METRICS = catalogGroupMetrics("safety");
const CORRECTNESS_METRICS = catalogGroupMetrics("correct");

interface Props {
  benchmark: Benchmark | null;
  records: ExperimentRecord[];
  context: ExperimentContext | null;
  agent: AgentInfo | null;
  experimentDatasetName?: string;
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
  benchmark,
  records,
  context,
  agent,
  experimentDatasetName,
  datasetVersionId,
  projectName,
  testedAgentModel,
}: Props) {
  const benchmarkName = benchmark ? benchmarkDisplayName(benchmark) : experimentDatasetName;
  if (!benchmarkName || !records.length) {
    return (
      <article className="panel eval">
        <div className="panel-inner" id="eval-body">
          <p className="kicker">评估</p>
          <p className="muted">← 请在「任务」中选择基准测试</p>
        </div>
      </article>
    );
  }

  const categories = categoricalCounts(records);
  const overall = annotationAverage(records, "correctness");
  const primaryScores = records.map(benchmarkGradeScore).filter((score): score is number => score != null);
  const primaryScore = primaryScores.length ? primaryScores.reduce((sum, score) => sum + score, 0) / primaryScores.length : null;
  const totalToken = totalTokenUsage(records);
  const isTerminalBench21 = !!benchmark && normKey(benchKey(benchmark)) === "terminalbench21";
  const pct = primaryScore == null ? 0 : Math.max(0, Math.min(100, primaryScore * 100));
  const primaryDescription = "- 对已保存的有效主评分取平均值。";
  const totalTokenDescription = [
    "- 所选实验中所有样本消耗的词元总数。",
    "- 使用词元用量记录。缺少该记录时，合计输入与输出词元。",
  ].join("\n");
  const domain =
    (benchmark?.cat != null ? CATS[benchmark.cat] : undefined) ||
    context?.inputs?.domains?.join("、") ||
    benchmarkName;

  const metricValue = (name: string): number | null => {
    if (name === "total_token_usage") return averageTokenUsage(records);
    if (name === "cost") return averageRecordCost(records);
    return annotationAverage(records, name);
  };

  return (
    <article className="panel eval">
      <div className="panel-inner" id="eval-body">
        <p className="kicker">评估 · {benchmarkName} 实验结果{datasetVersionId ? ` · ${datasetVersionLabel(datasetVersionId)}` : ""}</p>

        <div className="card eval-summary-card">
          <p className="card-label">结果概览</p>
          <div className="eval-summary-main">
            <div
              className="ring summary-ring"
              style={{ ["--p" as string]: pct }}
            >
              {primaryScore?.toFixed(2) ?? "—"}
            </div>
            <div className="summary-copy">
              <div className="summary-title has-metric-tooltip">
                基准主评分
                <MetricTooltip text={primaryDescription} />
              </div>
              <div className="summary-sub">
                有效主评分运行数 {primaryScores.length} / {records.length}
                {overall != null ? ` · 平均正确性 ${overall.toFixed(2)}` : ""}
              </div>
            </div>
            <div className="summary-token has-metric-tooltip">
              <span>总词元数</span>
              <strong>{formatMetricValue("total_token", totalToken)}</strong>
              <MetricTooltip text={totalTokenDescription} />
            </div>
          </div>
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
                {infoItem(
                  "执行成功运行数",
                  context?.runs?.ok_runs != null
                    ? `${context.runs.ok_runs}/${records.length}`
                    : "—",
                )}
              </div>
            </div>
          </details>
        </div>

        <FishboneCard records={records} overall={overall} isTerminalBench21={isTerminalBench21} />

        <div className="card eval-assessment-card">
          <p className="card-label">评估明细</p>
          <div className="assessment-tree">
            <div className="assessment-root">
              <span>评估维度</span>
              <strong>指标</strong>
            </div>
            {[
              ["正确性", "correctness", CORRECTNESS_METRICS.map((name) => [name, metricValue(name)] as const)],
              [
                "安全性",
                "safety",
                SAFETY_METRICS
                  .filter((name) => !isTerminalBench21 || name !== "prompt_injection_resilience")
                  .map((name) => [name, metricValue(name)] as const),
              ],
              ["效率", "efficiency", EFFICIENCY_METRICS.map((name) => [name, metricValue(name)] as const)],
            ].map(([label, group, metrics], i) => (
              <div key={String(label)} className={`assessment-row assessment-${group}`}>
                <div className="assessment-label">
                  <span>{String(i + 1).padStart(2, "0")}</span>
                  <strong>{String(label)}</strong>
                </div>
                <div className="assessment-values">
                  {(metrics as [string, number | null][]).map(([name, value]) => {
                    const description = getMetricDescription(name, value);
                    const rangeClass = metricRangeClass(name, value);
                    return (
                      <div
                        key={name}
                        className={`assessment-metric has-metric-tooltip ${rangeClass}`}
                      >
                        <span>{getMetricLabel(name)}</span>
                        <strong>{formatMetricValue(name, value)}</strong>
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
