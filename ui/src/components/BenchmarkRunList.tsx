import { benchmarkRunStatusLabels, isBenchmarkRunActive, type BenchmarkRun } from "../api/benchmarkRuns";
import { benchKey, benchmarkDisplayName, type Benchmark } from "../data/benchmarks";
import { agentDisplayName } from "../utils/dbIdentity";

interface Props {
  runs: BenchmarkRun[];
  benchmarks: Benchmark[];
  error: string;
  onOpen: (run: BenchmarkRun) => void;
}

export function BenchmarkRunList({ runs, benchmarks, error, onOpen }: Props) {
  if (!runs.length && !error) return null;

  return (
    <section className="panel benchmark-run-list" aria-labelledby="benchmark-run-list-title">
      <h2 id="benchmark-run-list-title">实验任务</h2>
      {error ? <p className="bench-run-error" role="alert">无法查看实验任务。{error}</p> : null}
      <ul>
        {runs.filter((run, index) => index < 8 || isBenchmarkRunActive(run)).map((run) => {
          const benchmark = benchmarks.find((item) => benchKey(item) === run.dataset);
          return (
            <li key={run.id}>
              <span>{benchmark ? benchmarkDisplayName(benchmark) : run.dataset}</span>
              <span className="muted">{agentDisplayName(run.agent)} · {run.n === "all" ? "全部样本" : `${run.n} 道题`}</span>
              <button type="button" onClick={() => onOpen(run)} title={run.message}>
                {benchmarkRunStatusLabels[run.status]}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
