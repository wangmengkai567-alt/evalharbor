import { useEffect, useState, type FormEvent } from "react";
import { assignAdapterDataset, connectionLabels, type AdapterSettings } from "../api/adapterSettings";
import { datasetVersionLabel, listSavedDatasetVersions, type PublishedDataset, type SavedDatasetVersion } from "../api/generatedDatasets";
import { DatasetGenerator } from "./DatasetGenerator";

export interface AgentEvaluationActions {
  datasets: PublishedDataset[];
  onPublish: (dataset: PublishedDataset, count: number) => void;
  onRun: (dataset: string, name: string, jobId?: string, versionId?: string, agentId?: string) => void;
}

function ReuseDataset({ agent, datasets, onUpdated, onBack }: {
  agent: AdapterSettings;
  datasets: PublishedDataset[];
  onUpdated: (result: AdapterSettings) => void;
  onBack: () => void;
}) {
  const [datasetId, setDatasetId] = useState(agent.dataset?.dataset_id ?? "");
  const [versionId, setVersionId] = useState(agent.dataset?.version_id ?? "");
  const [versions, setVersions] = useState<SavedDatasetVersion[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dataset = datasets.find(({ dataset_id }) => dataset_id === datasetId);

  useEffect(() => {
    if (!datasetId) return;
    const controller = new AbortController();
    void listSavedDatasetVersions(datasetId, controller.signal).then(
      (items) => { if (!controller.signal.aborted) setVersions(items); },
      (reason: Error) => { if (!controller.signal.aborted) setError(reason.message); },
    );
    return () => controller.abort();
  }, [datasetId]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dataset || !versions.some(({ version_id }) => version_id === versionId)) return;
    setBusy(true);
    setError("");
    try {
      onUpdated(await assignAdapterDataset(agent, datasetId, versionId));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }

  return <form className="dataset-fields" onSubmit={(event) => void submit(event)}>
    <h3>复用已发布的测试集</h3>
    <fieldset className="dataset-columns" disabled={busy}>
      <label>测试集<select required value={datasetId} onChange={(e) => {
        const id = e.target.value;
        setError(""); setVersions([]); setDatasetId(id);
        setVersionId(datasets.find(({ dataset_id }) => dataset_id === id)?.latest_version_id ?? "");
      }}>
        <option value="">选择可复用的测试集</option>
        {datasets.map((item) => <option key={item.dataset_id} value={item.dataset_id}>{item.name}</option>)}
      </select></label>
      <label>版本<select required value={versionId} disabled={!versions.length} onChange={(e) => setVersionId(e.target.value)}>
        {!versions.length && <option value="">{datasetId ? "正在加载版本…" : "请选择测试集"}</option>}
        {versions.map(({ version_id }) => <option key={version_id} value={version_id}>{datasetVersionLabel(version_id)}</option>)}
      </select></label>
    </fieldset>
    {error && <p role="alert" className="dataset-error">{error}</p>}
    <div className="dataset-actions">
      <button type="submit" className="dataset-primary" disabled={busy || !versions.some((v) => v.version_id === versionId)}>设为当前测试集</button>
      <button type="button" className="dataset-secondary" disabled={busy} onClick={onBack}>取消</button>
    </div>
  </form>;
}

export function AgentEvaluation({
  agent, admin, datasets, onPublish, onRun, onBack, onEdit, onUpdated,
}: AgentEvaluationActions & {
  agent: AdapterSettings;
  admin: boolean;
  onBack: () => void;
  onEdit: () => void;
  onUpdated: (result: AdapterSettings) => void;
}) {
  const [mode, setMode] = useState<"generate" | "reuse">();
  const [notice, setNotice] = useState("");
  const current = agent.dataset;
  const source = datasets.find((dataset) =>
    dataset.dataset_id === current?.dataset_id && dataset.agent_id === agent.id
    && dataset.project_name === agent.project?.name);
  function assigned(result: AdapterSettings) {
    onUpdated(result);
    setMode(undefined);
    setNotice("已更新当前测试集。");
  }

  return <section className="dataset-agent dataset-fields">
    <div className="settings-bar">
      <button type="button" className="console-link" onClick={onBack}>返回智能体列表</button>
      {admin && <button type="button" className="console-secondary settings-create" onClick={onEdit}>编辑智能体</button>}
    </div>
    <h2>{agent.label}</h2>
    <p>{connectionLabels[agent.kind]} · {agent.enabled ? "已启用" : "已停用"}</p>
    {agent.project && <p>{agent.project.description}</p>}
    {!agent.project && admin && <p>请先在「编辑智能体」填写能力、工具和规则，以便生成测试集。</p>}
    <p>{current ? <>当前测试集：<strong>{current.name} · {datasetVersionLabel(current.version_id)}</strong></> : "尚未关联测试集。"}</p>
    {notice && <p role="status">{notice}</p>}
    {!mode && <div className="dataset-actions">
      {current && <button type="button" className="dataset-primary" disabled={!agent.enabled}
        onClick={() => onRun(current.dataset_id, current.name, undefined, current.version_id, agent.id)}>运行评测</button>}
      {admin && agent.project && <button type="button" className={current ? "dataset-secondary" : "dataset-primary"}
        onClick={() => { setNotice(""); setMode("generate"); }}>生成测试集</button>}
      {admin && datasets.length > 0 && <button type="button" className="dataset-secondary"
        onClick={() => { setNotice(""); setMode("reuse"); }}>复用测试集</button>}
    </div>}
    {mode === "generate" && agent.project && <>
      <DatasetGenerator active datasets={datasets} source={source} agent={{ ...agent, project: agent.project }}
        onPublish={(dataset, count) => {
          onPublish(dataset, count);
          assigned({ ...agent, dataset: { dataset_id: dataset.dataset_id, version_id: dataset.latest_version_id, name: dataset.name } });
        }} />
      <button type="button" className="console-link" onClick={() => setMode(undefined)}>返回评测</button>
    </>}
    {mode === "reuse" && <ReuseDataset agent={agent} datasets={datasets} onUpdated={assigned} onBack={() => setMode(undefined)} />}
  </section>;
}
