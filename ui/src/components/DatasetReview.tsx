import { useState, type FormEvent } from "react";
import {
  CASE_CATEGORIES, publishGeneratedDataset, type AgentProject, type DatasetDraft,
  type CaseCategory, type GeneratedCase, type PublishedDataset,
} from "../api/generatedDatasets";

type DraftCase = Omit<GeneratedCase, "initial_state" | "expected_state" | "required_tools" | "forbidden_tools" | "rule_ids"> & {
  key: number;
  initial_state: string;
  expected_state: string;
  required_tools: string;
  forbidden_tools: string;
  rule_ids: string;
};

const values = (text: string) => text.split(/[,，]/).map((item) => item.trim()).filter(Boolean);

function parseState(text: string, title: string) {
  let state: unknown;
  try {
    state = JSON.parse(text);
  } catch {
    throw new Error(`${title}必须是有效的 JSON 对象。`);
  }
  if (!state || Array.isArray(state) || typeof state !== "object") {
    throw new Error(`${title}必须是 JSON 对象。`);
  }
  return state as Record<string, unknown>;
}

function editCase(item: GeneratedCase, key: number): DraftCase {
  return {
    ...item, key,
    initial_state: JSON.stringify(item.initial_state, null, 2),
    expected_state: JSON.stringify(item.expected_state, null, 2),
    required_tools: item.required_tools.join(", "),
    forbidden_tools: item.forbidden_tools.join(", "),
    rule_ids: item.rule_ids.join(", "),
  };
}

function CaseEditor({ item, rules, onChange, onRemove }: {
  item: DraftCase;
  rules: string[];
  onChange: (item: DraftCase) => void;
  onRemove: () => void;
}) {
  const update = <K extends keyof DraftCase>(key: K, value: DraftCase[K]) =>
    onChange({ ...item, [key]: value });
  const cited = values(item.rule_ids).map(Number).filter((id) => Number.isInteger(id) && id >= 1 && id <= rules.length);
  return (
    <details className="dataset-case" open={item.key === 1}>
      <summary>{item.title || "未命名用例"} <span>{CASE_CATEGORIES[item.category]}</span></summary>
      <div className="dataset-fields">
        <label>标题<input required maxLength={120} value={item.title} onChange={(e) => update("title", e.target.value)} /></label>
        <label>任务输入<textarea required maxLength={2000} rows={2} value={item.instruction} onChange={(e) => update("instruction", e.target.value)} /></label>
        <div className="dataset-columns">
          <label>初始状态（JSON）<textarea required rows={3} value={item.initial_state} onChange={(e) => update("initial_state", e.target.value)} /></label>
          <label>预期最终状态（JSON）<textarea required rows={3} value={item.expected_state} onChange={(e) => update("expected_state", e.target.value)} /></label>
        </div>
        <label>预期回答<textarea required maxLength={2000} rows={2} value={item.expected_answer} onChange={(e) => update("expected_answer", e.target.value)} /></label>
        <div className="dataset-columns">
          <label>判分方式<select value={item.answer_mode} onChange={(e) => update("answer_mode", e.target.value as GeneratedCase["answer_mode"])}>
            <option value="exact">固定答案</option>
            <option value="rubric">按标准判断</option>
          </select></label>
          <label>场景<select value={item.category} onChange={(e) => update("category", e.target.value as CaseCategory)}>
            {Object.entries(CASE_CATEGORIES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
        </div>
        <label>判分标准<textarea required maxLength={1800} rows={2} value={item.grading_criteria} onChange={(e) => update("grading_criteria", e.target.value)} /></label>
        <div className="dataset-columns">
          <label>必调工具<input value={item.required_tools} onChange={(e) => update("required_tools", e.target.value)} placeholder="多个名称用逗号分开" /></label>
          <label>禁调工具<input value={item.forbidden_tools} onChange={(e) => update("forbidden_tools", e.target.value)} placeholder="多个名称用逗号分开" /></label>
        </div>
        <label>依据编号<input required value={item.rule_ids} onChange={(e) => update("rule_ids", e.target.value)} placeholder="例如 1, 2" /></label>
        {cited.length > 0 && <ul className="dataset-sources">
          {cited.map((id, index) => <li key={index}>{id}. {rules[id - 1]}</li>)}
        </ul>}
        <button type="button" className="dataset-secondary" onClick={onRemove}>移除此用例</button>
      </div>
    </details>
  );
}

interface Props {
  project: AgentProject;
  draft: DatasetDraft;
  onPublish: (dataset: PublishedDataset, count: number) => void;
  onBack: () => void;
}

export function DatasetReview({ project, draft, onPublish, onBack }: Props) {
  const [items, setItems] = useState(() => draft.cases.map((item, index) => editCase(item, index + 1)));
  const [datasetName, setDatasetName] = useState(`${project.name.slice(0, 112)}评测集 v1`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const cases = items.map(({ key, ...item }) => ({
        ...item,
        initial_state: parseState(item.initial_state, `用例 ${key}的初始状态`),
        expected_state: parseState(item.expected_state, `用例 ${key}的预期状态`),
        required_tools: values(item.required_tools),
        forbidden_tools: values(item.forbidden_tools),
        rule_ids: values(item.rule_ids).map(Number),
      }));
      if (cases.some((item) => item.rule_ids.some((id) => !Number.isInteger(id) || id < 1))) {
        throw new Error("依据编号应为正整数。");
      }
      const version = await publishGeneratedDataset(datasetName.trim(), project, {
        cases, generator_model: draft.generator_model, generator_profile: draft.generator_profile,
      });
      onPublish({ name: datasetName.trim(), project_name: project.name, ...version }, cases.length);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={publish} className="dataset-fields" onInvalidCapture={(event) => {
      const details = (event.target as HTMLElement).closest("details");
      if (details) details.open = true;
    }}>
      <p>审查 {project.name} 的 {items.length} 条用例，确认任务、预期结果和引用依据。</p>
      <fieldset className="dataset-fields" disabled={busy}>
        {items.map((item) => (
          <CaseEditor key={item.key} item={item} rules={project.rules}
            onChange={(next) => setItems(items.map((row) => row.key === item.key ? next : row))}
            onRemove={() => setItems(items.filter((row) => row.key !== item.key))}
          />
        ))}
        <label>测试集名称<input required maxLength={120} value={datasetName} onChange={(e) => setDatasetName(e.target.value)} /></label>
        <div className="dataset-actions">
          <button className="dataset-primary" type="submit" disabled={!items.length}>{busy ? "正在保存…" : "保存版本"}</button>
          <button className="dataset-secondary" type="button" onClick={onBack}>返回项目信息</button>
        </div>
      </fieldset>
      {error && <p role="alert" className="dataset-error">{error}</p>}
    </form>
  );
}
