import { useEffect, useState } from "react";
import type { BenchmarkRun } from "../api/benchmarkRuns";
import { datasetVersionLabel, listGeneratedDatasets, type PublishedDataset } from "../api/generatedDatasets";
import type { ExperimentSummary } from "../api/types";
import "../styles/datasetWorkshop.css";
import { AgentAdapterSettings } from "./AgentAdapterSettings";
import { BenchmarkRunList } from "./BenchmarkRunList";
import { DatasetGenerator } from "./DatasetGenerator";
import { DatasetImport } from "./DatasetImport";
import { ConsoleIcon } from "./ConsoleIcon";
import { DatasetVersions } from "./DatasetVersions";

const modes = ["历史版本", "AI 生成", "导入文件", "智能体"] as const;
const modeIcons = { 历史版本: "datasets", "AI 生成": "spark", 导入文件: "upload", 智能体: "agent" } as const;

interface Props {
  active: boolean;
  requestedDatasetId: string | null;
  experiments: ExperimentSummary[];
  runs: BenchmarkRun[];
  runsError: string;
  agentName: (id: string) => string;
  onRun: (dataset: string, name: string, jobId?: string, versionId?: string, agentId?: string) => void;
  onAgentsChanged: () => void;
  onExperimentSelect: (id: string) => void;
}

export function DatasetWorkshop(props: Props) {
  const { active, requestedDatasetId } = props;
  const [datasets, setDatasets] = useState<PublishedDataset[] | null>(null);
  const [mode, setMode] = useState<typeof modes[number]>("历史版本");
  const [datasetId, setDatasetId] = useState("");
  const [publishedVersion, setPublishedVersion] = useState("");
  const [notice, setNotice] = useState("");
  const [listError, setListError] = useState("");
  const [listAttempt, setListAttempt] = useState(0);
  const historyId = datasetId || requestedDatasetId || datasets?.[0]?.dataset_id || "";

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    setListError("");
    listGeneratedDatasets(controller.signal).then(
      (items) => { if (!controller.signal.aborted) setDatasets(items); },
      (reason: Error) => { if (!controller.signal.aborted) setListError(reason.message); },
    );
    return () => controller.abort();
  }, [active, listAttempt]);

  useEffect(() => {
    if (!requestedDatasetId) return;
    setDatasetId(requestedDatasetId);
    setMode("历史版本");
    setNotice("");
  }, [requestedDatasetId]);

  function history(id: string) {
    setDatasetId(id);
    setMode("历史版本");
    setNotice("");
  }

  function published(dataset: PublishedDataset, count: number) {
    history(dataset.dataset_id);
    setPublishedVersion(dataset.latest_version_id);
    setNotice(`已发布 ${dataset.name} · ${datasetVersionLabel(dataset.latest_version_id)}，共 ${count} 条用例。`);
    updateDatasets(dataset);
  }

  function updateDatasets(dataset: PublishedDataset) {
    setDatasets((items) => [dataset, ...(items ?? []).filter((item) => item.dataset_id !== dataset.dataset_id)]);
  }

  return (
    <article className="panel dataset-workshop">
      <div className="dataset-layout">
        <section className="dataset-card" aria-labelledby="dataset-workshop-title">
          <h2 id="dataset-workshop-title">评测工作区</h2>
          <div className="dataset-modes" role="group" aria-label="测试集操作">
            {modes.map((name) => <button key={name} type="button" aria-pressed={mode === name}
              className="console-tab"
              onClick={() => {
                if (mode === name) return;
                setMode(name);
                setNotice("");
              }}><ConsoleIcon name={modeIcons[name]} size={16} />{name}</button>)}
          </div>
          {notice && <p role="status">{notice}</p>}
          {active && mode === "智能体" && <AgentAdapterSettings
            onChanged={props.onAgentsChanged}
            workflow={{ datasets: datasets ?? [], onPublish: updateDatasets, onRun: props.onRun }} />}
          {mode === "AI 生成" && <DatasetGenerator active={active} datasets={datasets ?? []} onPublish={published} />}
          {mode === "导入文件" && <DatasetImport datasets={datasets ?? []} onPublish={published} />}
          {mode === "历史版本" && (datasets ? <DatasetVersions key={historyId + ":" + publishedVersion}
            datasetId={historyId} onSelect={history} onRun={props.onRun}
            datasets={datasets} onPublish={published} /> : !listError && <p role="status">正在加载已保存的测试集…</p>)}
        </section>
        <PublishedDatasets {...props} selectedId={mode === "历史版本" ? historyId : undefined} history={history} datasets={datasets} listError={listError}
          retry={() => setListAttempt((value) => value + 1)} />
      </div>
    </article>
  );
}

function PublishedDatasets({
  selectedId, experiments, runs, runsError, agentName, onRun, onExperimentSelect, datasets, listError, history, retry,
}: Props & { selectedId?: string; history: (id: string) => void; datasets: PublishedDataset[] | null; listError: string; retry: () => void }) {
  const datasetNameForRun = (id: string) =>
    datasets?.find((entry) => entry.dataset_id === id)?.name
    ?? experiments.find((entry) => entry.dataset_id === id)?.dataset_name
    ?? id;

  return (
    <aside className="dataset-sidebar" aria-label="已保存的测试集和评测结果">
      <section className="dataset-card">
        <h3>已保存的测试集</h3>
        {listError ? <p role="alert" className="dataset-error">
          无法加载已保存的测试集。{listError} <button type="button" className="console-link" onClick={retry}>重试</button>
        </p> : datasets === null ? <p role="status">正在加载已保存的测试集…</p>
          : datasets.length === 0 && <p>审查并保存用例后，版本会出现在这里。</p>}
        <ul className="dataset-runs">
          {datasets?.map((item) => (
            <li className="dataset-saved" key={item.dataset_id} data-selected={selectedId === item.dataset_id || undefined}>
              <button type="button" className="dataset-open" aria-current={selectedId === item.dataset_id || undefined} onClick={() => history(item.dataset_id)}>
                <strong>{item.name}</strong>
                <small>{item.project_name} · 最新<span className="numeric">{datasetVersionLabel(item.latest_version_id)}</span> · 版本管理</small>
              </button>
              <button type="button" className="dataset-secondary" onClick={() => onRun(item.dataset_id, item.name, undefined, item.latest_version_id)}>
                运行最新版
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
        <h3>自建测试集的评测结果</h3>
        <ul className="dataset-runs">
          {experiments.map((experiment) => <li key={experiment.id}>
            <button type="button" className="dataset-secondary" onClick={() => onExperimentSelect(experiment.id)}>
              <span>{typeof experiment.metadata?.experiment_label === "string"
                ? experiment.metadata.experiment_label
                : experiment.dataset_name}</span>
              <small>{experiment.submittedVersionId ? <>提交<span className="numeric">{datasetVersionLabel(experiment.submittedVersionId)}</span></> : "提交版本未知"}</small>
              {experiment.dataset_version_id && <small>实际运行<span className="numeric">{datasetVersionLabel(experiment.dataset_version_id)}</span></small>}
            </button>
          </li>)}
        </ul>
      </section>}
    </aside>
  );
}
