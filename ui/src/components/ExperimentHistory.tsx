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
      <h2 id="history-title">历史实验</h2>
      {experiments.length ? (
        <ul className="catalog-items">
          {experiments.map((experiment) => {
            const benchmark = benchmarks.find(({ experimentIds }) => experimentIds?.includes(experiment.id));
            const agent = dbAgentFromExperiment(experiment);
            const count = experimentRunCount(experiment);
            return (
              <li key={experiment.id}>
                <span className="dashboard-icon dashboard-icon--experiments"><ConsoleIcon name="experiments" size={21} /></span>
                <div className="catalog-item-name">
                  <strong>{benchmark ? benchmarkDisplayName(benchmark) : experiment.dataset_name}</strong>
                  <small>{[runLabel(experiment), agent ? agentDisplayName(agent.label) : null].filter(Boolean).join(" · ")}</small>
                </div>
                <div className="catalog-status"><span className={`catalog-pill${count ? " can-run" : ""}`}>{count ? "已有结果" : "暂无结果"}</span>{count > 0 && <small>{count} 个样本</small>}</div>
                {count > 0 && <div className="catalog-actions">
                  <button type="button" className="console-secondary" onClick={() => navigate("trace", experiment.id)}>查看轨迹</button>
                  <button type="button" className="console-primary" onClick={() => navigate("evaluation", experiment.id)}>查看结果</button>
                </div>}
              </li>
            );
          })}
        </ul>
      ) : <p className="console-empty">{loading ? "正在加载实验…" : "暂无实验记录。"}</p>}
    </section>
  );
}
