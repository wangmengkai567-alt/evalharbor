import { useEffect, useState } from "react";
import {
  datasetVersionLabel, exportUrl, listSavedDatasetVersions, readDatasetVersion,
  type SavedDatasetVersion, type VersionDetail,
} from "../api/generatedDatasets";
import type { DatasetActions } from "./DatasetImport";
import { DatasetReview } from "./DatasetReview";

interface Props extends DatasetActions {
  datasetId: string;
  onSelect: (id: string) => void;
  onRun: (dataset: string, name: string, jobId?: string, versionId?: string) => void;
}

export function DatasetVersions({ datasets, datasetId, onSelect, onRun, onPublish }: Props) {
  const [versions, setVersions] = useState<SavedDatasetVersion[]>([]);
  const [selected, setSelected] = useState("");
  const [detail, setDetail] = useState<VersionDetail>();
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const dataset = datasets.find((item) => item.dataset_id === datasetId);

  useEffect(() => {
    if (!datasetId) return;
    const controller = new AbortController();
    listSavedDatasetVersions(datasetId, controller.signal).then((items) => {
      if (controller.signal.aborted) return;
      setVersions(items);
      if (items.length) setSelected(items[0].version_id);
      else setError("此测试集没有可用的版本。");
    }, (e: Error) => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [datasetId]);

  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    readDatasetVersion(datasetId, selected, controller.signal).then(
      (item) => { if (!controller.signal.aborted) setDetail(item); },
      (e: Error) => { if (!controller.signal.aborted) setError(e.message); },
    );
    return () => controller.abort();
  }, [datasetId, selected]);

  if (!dataset) return <p>请选择已保存的测试集，查看版本、导出或创建草稿。</p>;
  const index = versions.findIndex((item) => item.version_id === selected);
  const previous = versions[index + 1];

  if (editing && detail) {
    const source = { ...dataset, latest_version_id: versions[0].version_id };
    return <>
      <h3>草稿来自 {dataset.name} · {datasetVersionLabel(selected)}</h3>
      <DatasetReview draft={detail.draft} project={detail.draft.project} datasets={[source]} source={source}
        onPublish={onPublish} onBack={() => setEditing(false)} backLabel="返回版本详情" />
    </>;
  }

  return <div className="dataset-fields">
    <label>已发布测试集
      <select value={datasetId} onChange={(e) => onSelect(e.target.value)}>
        {datasets.map((item) => <option key={item.dataset_id} value={item.dataset_id}>{item.name}</option>)}
      </select>
    </label>
    {versions.length > 0 && <label>选择历史版本
      <select value={selected} onChange={(e) => {
        setDetail(undefined);
        setError("");
        setSelected(e.target.value);
      }}>
        {versions.map((item, i) => <option key={item.version_id} value={item.version_id}>
          V{versions.length - i} · {datasetVersionLabel(item.version_id)} · {new Date(item.created_at).toLocaleString("zh-CN")}
        </option>)}
      </select>
    </label>}
    {error ? <p role="alert" className="dataset-error">{error}</p> : !detail ? <p>正在读取版本…</p> : <>
      <div className="dataset-version">
        <h3>{detail.draft.cases.length} 条用例 · 已发布，只读</h3>
        <p>{previous ? `与上一版（${datasetVersionLabel(previous.version_id)}）相比` : "首次发布"}</p>
        {(["added", "modified", "removed"] as const).map((key) => (
          <p key={key}><strong>{{ added: "新增", modified: "修改", removed: "移除" }[key]} {detail[key].length}</strong>
            {detail[key].length > 0 && `　${detail[key].join("、")}`}
          </p>
        ))}
      </div>
      <div className="dataset-actions">
        <button type="button" className="dataset-primary" onClick={() => setEditing(true)}>从此版本创建草稿</button>
        <button type="button" className="dataset-secondary" onClick={() => onRun(datasetId, dataset.name, undefined, selected)}>运行此版本</button>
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
    </>}
  </div>;
}
