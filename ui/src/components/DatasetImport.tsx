import { useState } from "react";
import { CASE_CATEGORIES, previewDatasetFile, type DatasetFile, type PublishedDataset } from "../api/generatedDatasets";
import { DatasetReview } from "./DatasetReview";

const project = {
  name: "订单查询", description: "按订单号查询物流，不允许修改订单。",
  tools: [{ name: "lookup", description: "读取订单" }, { name: "update", description: "修改订单" }],
  rules: ["如实返回订单状态。", "查询时不得修改订单。"],
};
const example = {
  task_id: "order-001", title: "查询发货状态", category: "normal",
  instruction: "订单 A01 发货了吗？",
  initial_state: { orders: [{ id: "A01", status: "已发货" }] },
  expected_answer: "已发货", expected_state: { orders: [{ id: "A01", status: "已发货" }] },
  answer_mode: "exact", grading_criteria: "回答与订单状态一致。",
  required_tools: ["lookup"], forbidden_tools: ["update"], rule_ids: [1, 2],
};
const templates = {
  json: JSON.stringify({ project, cases: [example] }, null, 2),
  jsonl: [JSON.stringify({ project }), JSON.stringify(example)].join("\n"),
};

export interface DatasetActions {
  datasets: PublishedDataset[];
  onPublish: (dataset: PublishedDataset, count: number) => void;
}

export function DatasetImport(props: DatasetActions) {
  const [file, setFile] = useState<File>();
  const [draft, setDraft] = useState<DatasetFile>();
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState(false);

  async function preview(file: File) {
    setBusy(true);
    setErrors([]);
    setDraft(undefined);
    try {
      const result = await previewDatasetFile(file);
      setErrors(result.errors);
      if (result.draft) setDraft(result.draft);
    } catch (error) {
      setErrors([(error as Error).message]);
    } finally {
      setBusy(false);
    }
  }

  if (review && draft) return <DatasetReview {...props} project={draft.project} draft={draft}
    backLabel="返回预览" onBack={() => setReview(false)} />;

  return <div className="dataset-fields">
    <p>下载带示例的字段模板。使用 UTF-8 编码，最多 20 条用例、2 MB。每条用例的 task_id 必须唯一，后续版本沿用同一 ID。</p>
    <div className="dataset-actions">
      {Object.entries(templates).map(([format, content]) =>
        <a key={format} className="dataset-secondary" download={`dataset-template.${format}`}
          href={`data:application/json;charset=utf-8,${encodeURIComponent(content)}`}>
          下载 {format.toUpperCase()} 模板
        </a>)}
    </div>
    <p>JSON 包含 project 和 cases。JSONL 首行为项目定义，后续每行一条用例。依据编号从 1 开始。</p>
    <label>选择文件
      <input type="file" disabled={busy} accept=".json,.jsonl" onChange={(e) => {
        setFile(e.target.files?.[0]);
        setErrors([]);
        setDraft(undefined);
      }} />
    </label>
    <div className="dataset-actions">
      <button type="button" className="dataset-secondary" disabled={!file || busy}
        onClick={() => file && void preview(file)}>{busy ? "校验中…" : "预览并校验"}</button>
    </div>
    {errors.length > 0 && <div className="dataset-error" role="alert">
      <strong>请修正文件后重新选择</strong>
      <ul className="dataset-sources">{errors.map((item, index) => <li key={index}>{item}</li>)}</ul>
    </div>}
    {draft && <>
      <p role="status">{draft.project.name} · {draft.cases.length} 条用例校验通过，尚未发布。</p>
      <ul className="dataset-sources">{draft.cases.map((item) => (
        <li key={item.task_id}>{item.task_id} · {CASE_CATEGORIES[item.category]} · {item.instruction}</li>
      ))}</ul>
      <div className="dataset-actions"><button type="button" className="dataset-primary"
        onClick={() => setReview(true)}>进入审核</button></div>
    </>}
  </div>;
}
