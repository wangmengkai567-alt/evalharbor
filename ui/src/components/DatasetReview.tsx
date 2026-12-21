import { useState, type FormEvent } from "react";
import type { AgentChoice } from "../api/adapterSettings";
import {
  CASE_CATEGORIES, datasetVersionLabel, publishGeneratedDataset, type AgentProject, type DatasetDraft,
  type CaseCategory, type GeneratedCase, type PublishedDataset,
} from "../api/generatedDatasets";

type DraftCase = Omit<GeneratedCase, "initial_state" | "expected_state" | "rule_ids" | "relevant_document_ids"> & {
  key: number;
  initial_state: string;
  expected_state: string;
  rule_ids: string;
  relevant_document_ids: string;
};

const values = (text: string) => text.split(/[,，]/).map((item) => item.trim()).filter(Boolean);

function parseState(text: string, title: string) {
  let state: unknown;
  try {
    state = JSON.parse(text, (_, value) => {
      if (typeof value === "number" && (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)))) {
        throw new RangeError(`${title}含超出安全范围的数字，请用字符串保存。`);
      }
      return value;
    });
  } catch (error) {
    if (error instanceof RangeError) throw error;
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
    rule_ids: item.rule_ids.join(", "),
    relevant_document_ids: item.relevant_document_ids?.join("\n") ?? "",
  };
}

function CaseEditor({ item, rules, tools, onChange, onRemove }: {
  item: DraftCase;
  rules: string[];
  tools: AgentProject["tools"];
  onChange: (item: DraftCase) => void;
  onRemove: () => void;
}) {
  const update = <K extends keyof DraftCase>(key: K, value: DraftCase[K]) =>
    onChange({ ...item, [key]: value });
  const cited = values(item.rule_ids).map(Number).filter((id) => Number.isInteger(id) && id >= 1 && id <= rules.length);
  return (
    <details className="dataset-case" open={item.key === 1}>
      <summary>{item.task_id} · {item.title || "未命名用例"} <span>{CASE_CATEGORIES[item.category]}</span></summary>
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
        <label>相关文档 ID（RAG Recall@K，可选）
          <textarea rows={2} value={item.relevant_document_ids} onChange={(e) => update("relevant_document_ids", e.target.value)}
            placeholder="每行填写一个知识库文档 ID" />
        </label>
        <label>判分标准<textarea required maxLength={1800} rows={2} value={item.grading_criteria} onChange={(e) => update("grading_criteria", e.target.value)} /></label>
        {tools.length > 0 && <div className="dataset-columns">
          {(["required_tools", "forbidden_tools"] as const).map((key) => (
            <fieldset key={key} className="dataset-options">
              <legend>{key === "required_tools" ? "必调工具" : "禁调工具"}</legend>
              {tools.map(({ name, description }) => (
                <label key={name} title={description}>
                  <input type="checkbox" checked={item[key].includes(name)}
                    onChange={(e) => update(key, e.target.checked ? [...item[key], name] : item[key].filter((n) => n !== name))} />
                  {name}
                </label>
              ))}
            </fieldset>
          ))}
        </div>}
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
  datasets?: PublishedDataset[];
  source?: PublishedDataset;
  agent?: AgentChoice;
  backLabel?: string;
  onPublish: (dataset: PublishedDataset, count: number) => void;
  onBack: () => void;
}

export function DatasetReview({ project, draft, datasets = [], source, agent, backLabel = "返回项目信息", onPublish, onBack }: Props) {
  const [items, setItems] = useState(() => draft.cases.map((item, index) => editCase(item, index + 1)));
  const [targetId, setTargetId] = useState(source?.dataset_id ?? "");
  const [targets] = useState(() => datasets.filter((item) => item.project_name === project.name && (!agent || item.agent_id === agent.id)));
  const target = targets.find((item) => item.dataset_id === targetId);
  const [datasetName, setDatasetName] = useState(`${project.name.slice(0, 112)}评测集`);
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
        rule_ids: values(item.rule_ids).map(Number),
        relevant_document_ids: item.relevant_document_ids.split(/\r?\n/).map((id) => id.trim()).filter(Boolean),
      }));
      if (cases.some((item) => item.rule_ids.some((id) => !Number.isInteger(id) || id < 1))) {
        throw new Error("依据编号应为正整数。");
      }
      if (targetId && !target) throw new Error("目标测试集已不可用。");
      const name = target ? target.name : datasetName.trim();
      const version = await publishGeneratedDataset(name, project, {
        cases, generator_model: draft.generator_model, generator_profile: draft.generator_profile,
      }, target, agent);
      onPublish({ name, project_name: project.name, dataset_id: version.dataset_id, latest_version_id: version.version_id, agent_id: agent?.id ?? target?.agent_id }, cases.length);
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
        <details className="dataset-case"><summary>项目说明、工具与依据</summary><div>
          <p>{project.description}</p>
          {project.tools.map((tool) => <p key={tool.name}>{tool.name} · {tool.description}</p>)}
          <ol className="dataset-sources">{project.rules.map((rule, i) => <li key={i}>{rule}</li>)}</ol>
        </div></details>
        {items.map((item) => (
          <CaseEditor key={item.key} item={item} rules={project.rules} tools={project.tools}
            onChange={(next) => setItems(items.map((row) => row.key === item.key ? next : row))}
            onRemove={() => setItems(items.filter((row) => row.key !== item.key))}
          />
        ))}
        {targets.length > 0 && <label>发布到
          <select value={targetId} onChange={(e) => setTargetId(e.target.value)}>
            <option value="">新测试集</option>
            {targets.map((item) => <option key={item.dataset_id} value={item.dataset_id}>{item.name} · 新版本</option>)}
          </select>
        </label>}
        {target ? <p>将基于当前草稿发布完整版本。相对最新{datasetVersionLabel(target.latest_version_id)}，草稿中缺少的用例会在新版本中移除，历史版本保留。</p>
          : <label>测试集名称<input required maxLength={120} value={datasetName} onChange={(e) => setDatasetName(e.target.value)} /></label>}
        <div className="dataset-actions">
          <button className="dataset-primary" type="submit" disabled={!items.length}>{busy ? "正在发布…" : target ? "发布新版本" : "发布新测试集"}</button>
          <button className="dataset-secondary" type="button" onClick={onBack}>{backLabel}</button>
        </div>
      </fieldset>
      {error && <p role="alert" className="dataset-error">{error}</p>}
    </form>
  );
}
