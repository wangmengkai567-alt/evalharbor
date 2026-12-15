import { useEffect, useRef, useState } from "react";
import type { BenchmarkRun } from "../api/benchmarkRuns";
import { datasetVersionLabel, listGeneratedDatasets, type PublishedDataset } from "../api/generatedDatasets";
import type { ExperimentSummary } from "../api/types";
import "../styles/datasetWorkshop.css";
import { BenchmarkRunList } from "./BenchmarkRunList";
import { DatasetGenerator } from "./DatasetGenerator";

interface Props {
  active: boolean;
  requestedDatasetId: string | null;
  experiments: ExperimentSummary[];
  runs: BenchmarkRun[];
  runsError: string;
  agentName: (id: string) => string;
  onRun: (dataset: string, name: string, jobId?: string) => void;
  onExperimentSelect: (id: string) => void;
}

export function DatasetWorkshop(props: Props) {
  const { active } = props;
  const [datasets, setDatasets] = useState<PublishedDataset[] | null>(null);
  const [listError, setListError] = useState("");

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    setListError("");
    listGeneratedDatasets(controller.signal).then(
      (items) => { if (!controller.signal.aborted) setDatasets(items); },
      (reason: Error) => { if (!controller.signal.aborted) setListError(reason.message); },
    );
    return () => controller.abort();
  }, [active]);

  function published(dataset: PublishedDataset) {
    setDatasets((items) => [dataset, ...(items ?? []).filter((item) => item.dataset_id !== dataset.dataset_id)]);
  }

  return (
    <article className="panel dataset-workshop">
      <div className="dataset-layout">
        <section className="dataset-card" aria-labelledby="dataset-workshop-title">
          <h2 id="dataset-workshop-title">生成测试集</h2>
          <DatasetGenerator active={active} onPublish={published} />
        </section>
        <PublishedDatasets {...props} datasets={datasets} listError={listError} />
      </div>
    </article>
  );
}

function PublishedDatasets({
  requestedDatasetId, experiments, runs, runsError, agentName, onRun, onExperimentSelect, datasets, listError,
}: Props & { datasets: PublishedDataset[] | null; listError: string }) {
  const requestedDataset = useRef<HTMLLIElement>(null);
  const datasetNameForRun = (id: string) =>
    datasets?.find((entry) => entry.dataset_id === id)?.name
    ?? experiments.find((entry) => entry.dataset_id === id)?.dataset_name
    ?? id;

  useEffect(() => {
    if (!requestedDatasetId || !datasets) return;
    const frame = window.requestAnimationFrame(() => {
      requestedDataset.current?.scrollIntoView({ block: "nearest" });
      requestedDataset.current?.querySelector("button")?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [requestedDatasetId, datasets]);

  return (
    <aside className="dataset-sidebar" aria-label="已保存的测试集和评测结果">
      <section className="dataset-card">
        <h3>已保存的测试集</h3>
        {listError && <p role="alert" className="dataset-error">{listError}</p>}
        {!listError && datasets === null && <p>正在加载…</p>}
        {datasets?.length === 0 && <p>审查并保存用例后，版本会出现在这里。</p>}
        <ul className="dataset-runs">
          {datasets?.map((item) => (
            <li className="dataset-saved" key={item.dataset_id} ref={requestedDatasetId === item.dataset_id ? requestedDataset : undefined}>
              <div>
                <strong>{item.name}</strong>
                <small>{item.project_name} · 首次发布{datasetVersionLabel(item.version_id)}</small>
              </div>
              <button type="button" className="dataset-secondary" onClick={() => onRun(item.dataset_id, item.name)}>
                运行评测
              </button>
            </li>
          ))}
        </ul>
      </section>
      <BenchmarkRunList
        runs={runs}
        error={runsError}
        datasetName={datasetNameForRun}
        agentName={agentName}
        onOpen={(run) => onRun(run.dataset, datasetNameForRun(run.dataset), run.id)}
      />
      {experiments.length > 0 && <section className="dataset-card">
        <h3>生成测试集的评测结果</h3>
        <ul className="dataset-runs">
          {experiments.map((experiment) => <li key={experiment.id}>
            <button type="button" className="dataset-secondary" onClick={() => onExperimentSelect(experiment.id)}>
              <span>{typeof experiment.metadata?.experiment_label === "string"
                ? experiment.metadata.experiment_label
                : experiment.dataset_name}</span>
              {experiment.dataset_version_id ? <small>实际运行{datasetVersionLabel(experiment.dataset_version_id)}</small> : null}
            </button>
          </li>)}
        </ul>
      </section>}
    </aside>
  );
}
