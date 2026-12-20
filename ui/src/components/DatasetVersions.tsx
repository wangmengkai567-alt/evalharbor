import { useEffect, useState } from "react";
import {
  datasetVersionLabel, exportUrl, readDatasetVersion, type VersionDetail,
} from "../api/generatedDatasets";
import { useDatasetVersions } from "../hooks/useDatasetVersions";
import type { DatasetActions } from "./DatasetImport";
import { DatasetReview } from "./DatasetReview";

interface Props extends DatasetActions {
  datasetId: string;
  onSelect: (id: string) => void;
  onRun: (dataset: string, name: string, jobId?: string, versionId?: string) => void;
}

export function DatasetVersions({ datasets, datasetId, onSelect, onRun, onPublish }: Props) {
  const dataset = datasets.find((item) => item.dataset_id === datasetId);
  const { versions, error: versionsError, retry: retryVersions } = useDatasetVersions(dataset?.dataset_id ?? "");
  const [versionId, setVersionId] = useState("");
  const [detail, setDetail] = useState<VersionDetail>();
  const [detailError, setDetailError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState(false);
  const latest = versions?.[0];
  const selected = versionId || latest?.version_id;

  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    readDatasetVersion(datasetId, selected, controller.signal).then(
      (item) => { if (!controller.signal.aborted) setDetail(item); },
      (e: Error) => { if (!controller.signal.aborted) setDetailError(e.message); },
    );
    return () => controller.abort();
  }, [datasetId, selected, attempt]);

  if (!datasets.length) return <p>暂无已保存的测试集。</p>;
  const index = versions?.findIndex((item) => item.version_id === selected) ?? -1;
  const previous = index >= 0 ? versions?.[index + 1] : undefined;

  if (editing && dataset && latest && selected && detail) {
    const source = { ...dataset, latest_version_id: latest.version_id };
    return <>
      <h3>草稿来自 {dataset.name} · {datasetVersionLabel(selected)}</h3>
      <DatasetReview draft={detail.draft} project={detail.draft.project} datasets={[source]} source={source}
        onPublish={onPublish} onBack={() => setEditing(false)} backLabel="返回版本详情" />
    </>;
  }

  return <div className="dataset-fields">
    <label>已发布测试集
      <select value={dataset?.dataset_id ?? ""} onChange={(e) => onSelect(e.target.value)}>
        {!dataset && <option value="" disabled>请选择已保存的测试集</option>}
        {datasets.map((item) => <option key={item.dataset_id} value={item.dataset_id}>{item.name}</option>)}
      </select>
    </label>
    {versions && versions.length > 0 && <label>选择历史版本
      <select value={selected} onChange={(e) => {
        setDetail(undefined);
        setDetailError("");
        setVersionId(e.target.value);
      }}>
        {versions.map((item, i) => <option key={item.version_id} value={item.version_id}>
          V{versions.length - i} · {datasetVersionLabel(item.version_id)} · {new Date(item.created_at).toLocaleString("zh-CN")}
        </option>)}
      </select>
    </label>}
    {dataset && (versionsError ? <p role="alert" className="dataset-error">
      无法加载测试集版本。{versionsError} <button type="button" className="console-link" onClick={retryVersions}>重试</button>
    </p> : versions?.length === 0 ? <p>此测试集没有可用的版本。</p> : detailError ? <p role="alert" className="dataset-error">
      无法读取版本详情。{detailError} <button type="button" className="console-link" onClick={() => {
        setDetailError("");
        setAttempt((value) => value + 1);
      }}>重试</button>
    </p> : !detail || !selected ? <p role="status">{versions ? "正在读取版本详情…" : "正在加载版本…"}</p> : <>
      <div className="dataset-version">
        <div className="dataset-version-heading"><h3>{datasetVersionLabel(selected)}</h3><span className="dataset-version-state">{selected === latest?.version_id ? "最新版本" : "历史版本"} · 已发布，只读</span></div>
        <p><strong className="numeric">{detail.draft.cases.length}</strong> 条用例</p>
        <p>{previous ? `与上一版（${datasetVersionLabel(previous.version_id)}）相比` : "首次发布"}</p>
        <div className="dataset-version-changes">
          {(["added", "modified", "removed"] as const).map((key) => {
            const label = { added: "新增", modified: "修改", removed: "移除" }[key];
            const ids = detail[key];
            const count = <>{label} <strong className="numeric">{ids.length}</strong></>;
            return ids.length > 0 ? <details key={key}><summary>{count}</summary><p>{ids.join("、")}</p></details>
              : <div key={key}>{count}</div>;
          })}
        </div>
      </div>
      <div className="dataset-actions">
        <button type="button" className="dataset-primary" onClick={() => onRun(datasetId, dataset.name, undefined, selected)}>运行此版本</button>
        <button type="button" className="dataset-secondary" onClick={() => setEditing(true)}>从此版本创建草稿</button>
        {(["json", "jsonl"] as const).map((format) =>
          <a key={format} className="dataset-secondary" href={exportUrl(datasetId, selected, format)} download>
            导出 {format.toUpperCase()}
          </a>)}
      </div>
      {detail.draft.cases.map((item) => (
        <details className="dataset-case" key={item.task_id}>
          <summary>{item.task_id} · {item.title}</summary>
          <div>
            <p>{item.instruction}</p>
            <ol className="dataset-sources">{item.rule_ids.map((id) =>
              <li key={id} value={id}>{detail.draft.project.rules[id - 1]}</li>)}</ol>
            <pre>{JSON.stringify(item, null, 2)}</pre>
          </div>
        </details>
      ))}
    </>)}
  </div>;
}
