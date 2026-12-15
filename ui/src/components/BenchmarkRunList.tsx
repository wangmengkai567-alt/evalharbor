import { useId } from "react";
import { benchmarkRunLabel, isBenchmarkRunActive, type BenchmarkRun } from "../api/benchmarkRuns";
import { datasetVersionLabel } from "../api/generatedDatasets";
import { agentDisplayName } from "../utils/dbIdentity";

interface Props {
  runs: BenchmarkRun[];
  datasetName: (id: string) => string;
  agentName?: (id: string) => string;
  error: string;
  onOpen: (run: BenchmarkRun) => void;
}

export function BenchmarkRunList({ runs, datasetName, agentName = agentDisplayName, error, onOpen }: Props) {
  const titleId = useId();
  if (!runs.length && !error) return null;

  return (
    <section className="panel benchmark-run-list" aria-labelledby={titleId}>
      <h2 id={titleId}>实验任务</h2>
      {error ? <p className="bench-run-error" role="alert">无法查看实验任务。{error}</p> : null}
      <ul>
        {runs.filter((run, index) => index < 8 || isBenchmarkRunActive(run)).map((run) => {
          return (
            <li key={run.id}>
              <span>{datasetName(run.dataset)}</span>
              <span className="muted">{run.version_id && run.snapshot ? run.snapshot.agent : agentName(run.agent)} · {run.version_id ? `提交${datasetVersionLabel(run.version_id)}` : run.n === "all" ? "全部样本" : `${run.n} 道题`}</span>
              <button type="button" onClick={() => onOpen(run)} title={run.message}>
                {benchmarkRunLabel(run)}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
