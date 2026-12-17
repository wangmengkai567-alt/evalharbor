import type { ExperimentSummary } from "../api/types";
import { benchmarkDisplayName, type Benchmark } from "../data/benchmarks";
import type { Navigate } from "../navigation";
import { agentDisplayName, dbAgentFromExperiment } from "../utils/dbIdentity";
import { coverage, formatScore, resultDescription } from "../utils/eval";
import { isBenchmarkRunActive, type BenchmarkRun } from "../api/benchmarkRuns";
import { datasetVersionLabel } from "../api/generatedDatasets";
import { ConsoleIcon } from "./ConsoleIcon";
import { runLabel } from "./TraceControls";

interface Props {
  runs: BenchmarkRun[];
  experiments: ExperimentSummary[];
  benchmarks: Benchmark[];
  loading: boolean;
  navigate: Navigate;
}

export function ExperimentHistory({ runs, experiments, benchmarks, loading, navigate }: Props) {
  return (
    <section className="dashboard-card console-history" aria-labelledby="history-title">
      <div className="console-history-head">
        <h2 id="history-title">历史实验</h2>
        <span className="console-history-count">{experiments.length} 场</span>
      </div>
      {experiments.length ? (
        <div className="catalog-table catalog-table--runs" role="table" aria-label="历史实验列表">
          <div className="catalog-head" role="row">
            <span role="columnheader">实验</span>
            <span role="columnheader">智能体框架</span>
            <span role="columnheader">执行成功</span>
            <span role="columnheader">主评分覆盖</span>
            <span role="columnheader">样本均分</span>
            <span role="columnheader" className="catalog-head-actions">操作</span>
          </div>
          <ul className="catalog-items" role="rowgroup">
            {experiments.map((experiment) => {
              const benchmark = benchmarks.find(({ experimentIds }) => experimentIds?.includes(experiment.id));
              const agent = dbAgentFromExperiment(experiment);
              const s = experiment.result_summary;
              const running = runs.some((job) => job.experiment_id === experiment.id && isBenchmarkRunActive(job));
              return (
                <li key={experiment.id} role="row" title={resultDescription(experiment)}>
                  <span className="dashboard-icon dashboard-icon--experiments" aria-hidden="true"><ConsoleIcon name="experiments" size={21} /></span>
                  <div className="catalog-item-name" role="cell">
                    <strong>{benchmark ? benchmarkDisplayName(benchmark) : experiment.dataset_name}</strong>
                    {(experiment.metadata?.dataset_source === "generated" || experiment.submittedVersionId) &&
                      <small>{experiment.submittedVersionId ? `提交${datasetVersionLabel(experiment.submittedVersionId)}` : "提交版本未知"}</small>}
                    <small>{experiment.dataset_version_id ? `实际运行${datasetVersionLabel(experiment.dataset_version_id)}` : "版本未知"} · {runLabel(experiment)}</small>
                  </div>
                  <span className="catalog-cell" role="cell">{agent ? agentDisplayName(agent.label) : "—"}</span>
                  <span className="catalog-cell catalog-num" data-title="执行成功" role="cell">
                    {coverage(s.succeeded, s.planned)}
                    <small>{running ? "运行中" : s.recorded ? `记录 ${s.recorded} · 失败 ${s.failed}` : "无计划内运行"}</small>
                  </span>
                  <span className="catalog-cell catalog-num" data-title="主评分覆盖" role="cell">
                    {coverage(s.metric ? s.valid : null, s.planned)}
                    <small>有效样本 {s.example_count ? `${s.primary.scored_examples}/${s.example_count}` : "—"}</small>
                  </span>
                  <span className="catalog-cell catalog-num" data-title="样本均分" role="cell">
                    {formatScore(s.primary.sample_mean)}
                    <small>运行 {formatScore(s.primary.run_mean)}</small>
                  </span>
                  <div className="catalog-actions" role="cell">
                    {experiment.versionError ? <span role="alert">{experiment.versionError}</span> : <>
                      <button type="button" className="console-secondary" onClick={() => navigate("trace", experiment.id)}>查看轨迹</button>
                      <button type="button" className="console-primary" onClick={() => navigate("evaluation", experiment.id)}>查看结果</button>
                    </>}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      ) : <p className="console-empty">{loading ? "正在加载实验…" : "暂无实验记录。"}</p>}
    </section>
  );
}
