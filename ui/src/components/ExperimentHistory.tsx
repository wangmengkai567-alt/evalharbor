import type { ExperimentSummary } from "../api/types";
import { benchmarkDisplayName, type Benchmark } from "../data/benchmarks";
import type { Navigate } from "../navigation";
import { agentDisplayName, dbAgentFromExperiment } from "../utils/dbIdentity";
import { coverage, formatScore, resultDescription } from "../utils/eval";
import { isBenchmarkRunActive, type BenchmarkRun } from "../api/benchmarkRuns";
import { datasetVersionLabel } from "../api/generatedDatasets";
import "../styles/comparison.css";
import { runLabel } from "./TraceControls";

interface Props {
  selection: string[];
  onSelect: (ids: string[]) => void;
  runs: BenchmarkRun[];
  experiments: ExperimentSummary[];
  benchmarks: Benchmark[];
  loading: boolean;
  loadFailed: boolean;
  navigate: Navigate;
}

export function ExperimentHistory({ selection, onSelect, runs, experiments, benchmarks, loading, loadFailed, navigate }: Props) {
  const ids = selection.filter((id) => experiments.some((exp) => exp.id === id && !exp.versionError));
  return (
    <section className="dashboard-card console-history" aria-labelledby="history-title">
      <div className="console-history-head">
        <h2 id="history-title">历史实验</h2>
        <div className="comparison-actions">
          <span className="console-history-count">已选 {ids.length} / {experiments.length} 场 · 第一场为基准</span>
          {ids.length > 0 && <button className="console-link" onClick={() => onSelect([])}>清空选择</button>}
          <button className="console-primary" disabled={ids.length < 2} onClick={() => navigate("experiments", undefined, {
            comparison: { ids, filter: "all", sort: "change", page: 1 },
          })}>对比分析</button>
        </div>
      </div>
      {experiments.length ? (
        <div className="catalog-table catalog-table--runs" role="table" aria-label="历史实验列表">
          <div className="catalog-head" role="row">
            <span role="columnheader" className="compare-check">对比</span>
            <span role="columnheader">实验</span>
            <span role="columnheader">智能体框架</span>
            <span role="columnheader" className="catalog-head-number">执行成功</span>
            <span role="columnheader" className="catalog-head-number">主评分覆盖</span>
            <span role="columnheader" className="catalog-head-number">样本均分</span>
            <span role="columnheader" className="catalog-head-actions">操作</span>
          </div>
          <ul className="catalog-items" role="rowgroup">
            {experiments.map((experiment) => {
              const benchmark = benchmarks.find(({ experimentIds }) => experimentIds?.includes(experiment.id));
              const agent = dbAgentFromExperiment(experiment);
              const s = experiment.result_summary;
              const running = runs.some((job) => job.experiment_id === experiment.id && isBenchmarkRunActive(job));
              return (
                <li key={experiment.id} role="row" data-selected={ids.includes(experiment.id) || undefined} title={resultDescription(experiment)}>
                  <label className="compare-check" role="cell">
                    <input type="checkbox" checked={ids.includes(experiment.id)} disabled={Boolean(experiment.versionError)}
                      aria-label={`选择对比 ${experiment.dataset_name} ${runLabel(experiment)}`}
                      onChange={(event) => onSelect(event.target.checked ? [...ids, experiment.id] : ids.filter((id) => id !== experiment.id))} />
                    {ids[0] === experiment.id && <small className="history-baseline">基准</small>}
                  </label>
                  <div className="catalog-item-name" role="cell">
                    <strong>{benchmark ? benchmarkDisplayName(benchmark) : experiment.dataset_name}</strong>
                    {(experiment.metadata?.dataset_source === "generated" || experiment.submittedVersionId) &&
                      <small>{experiment.submittedVersionId ? <>提交<span className="numeric">{datasetVersionLabel(experiment.submittedVersionId)}</span></> : "提交版本未知"}</small>}
                    <small>{experiment.dataset_version_id ? <>实际运行<span className="numeric">{datasetVersionLabel(experiment.dataset_version_id)}</span></> : "版本未知"}</small>
                    <small>{runLabel(experiment)}</small>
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
                      <button type="button" className="console-link" onClick={() => navigate("evaluation", experiment.id)}>查看结果</button>
                    </>}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      ) : !loadFailed && <p className="console-empty" role="status">{loading ? "正在加载实验…" : "暂无实验记录。"}</p>}
    </section>
  );
}
