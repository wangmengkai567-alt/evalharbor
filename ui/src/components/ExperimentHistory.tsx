import type { ExperimentSummary } from "../api/types";
import { benchmarkDisplayName, type Benchmark } from "../data/benchmarks";
import type { Navigate } from "../navigation";
import { agentDisplayName, dbAgentFromExperiment } from "../utils/dbIdentity";
import { experimentRunCount } from "../utils/eval";
import { ConsoleIcon } from "./ConsoleIcon";
import { runLabel } from "./TraceControls";

interface Props {
  experiments: ExperimentSummary[];
  benchmarks: Benchmark[];
  loading: boolean;
  navigate: Navigate;
}

export function ExperimentHistory({ experiments, benchmarks, loading, navigate }: Props) {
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
            <span role="columnheader">结果</span>
            <span role="columnheader">样本</span>
            <span role="columnheader">失败</span>
            <span role="columnheader" className="catalog-head-actions">操作</span>
          </div>
          <ul className="catalog-items" role="rowgroup">
            {experiments.map((experiment) => {
              const benchmark = benchmarks.find(({ experimentIds }) => experimentIds?.includes(experiment.id));
              const agent = dbAgentFromExperiment(experiment);
              const count = experimentRunCount(experiment);
              const failed = experiment.failed_run_count ?? 0;
              return (
                <li key={experiment.id} role="row">
                  <span className="dashboard-icon dashboard-icon--experiments" aria-hidden="true"><ConsoleIcon name="experiments" size={21} /></span>
                  <div className="catalog-item-name" role="cell">
                    <strong>{benchmark ? benchmarkDisplayName(benchmark) : experiment.dataset_name}</strong>
                    <small>{runLabel(experiment)}</small>
                  </div>
                  <span className="catalog-cell" role="cell">{agent ? agentDisplayName(agent.label) : "—"}</span>
                  <div className="catalog-status" role="cell">
                    <span className={`catalog-pill${count ? " can-run" : ""}`}>{count ? "已有结果" : "暂无结果"}</span>
                  </div>
                  <span className="catalog-cell catalog-num" role="cell">{count || "—"}</span>
                  <span className={`catalog-cell catalog-num${failed ? " catalog-num--bad" : ""}`} role="cell">{failed || "—"}</span>
                  <div className="catalog-actions" role="cell">
                    {count > 0 && <>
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
