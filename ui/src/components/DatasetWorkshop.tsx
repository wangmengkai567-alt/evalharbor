import type { BenchmarkRun } from "../api/benchmarkRuns";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  CASE_CATEGORIES,
  datasetVersionLabel, generateDatasetDraft, listGeneratedDatasets, publishGeneratedDataset,
  type AgentProject, type CaseCategory, type GeneratedCase, type PublishedDataset,
} from "../api/generatedDatasets";
import type { ExperimentSummary } from "../api/types";
import "../styles/datasetWorkshop.css";
import { BenchmarkRunList } from "./BenchmarkRunList";

type DraftCase = Omit<GeneratedCase, "initial_state" | "expected_state" | "required_tools" | "forbidden_tools" | "rule_ids"> & {
  key: number;
  initial_state: string;
  expected_state: string;
  required_tools: string;
  forbidden_tools: string;
  rule_ids: string;
};

interface Review {
  project: AgentProject;
  model: string;
  cases: DraftCase[];
}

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

const lines = (text: string) => text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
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

export function DatasetWorkshop({ active, requestedDatasetId, experiments, runs, runsError, agentName, onRun, onExperimentSelect }: Props) {
  const requestedDataset = useRef<HTMLLIElement>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [tools, setTools] = useState("");
  const [rules, setRules] = useState("");
  const [categories, setCategories] = useState<CaseCategory[]>(["normal", "edge"]);
  const [count, setCount] = useState(6);
  const [review, setReview] = useState<Review | null>(null);
  const [datasetName, setDatasetName] = useState("");
  const [datasets, setDatasets] = useState<PublishedDataset[] | null>(null);
  const [listError, setListError] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const datasetNameForRun = (id: string) =>
    datasets?.find((entry) => entry.dataset_id === id)?.name
    ?? experiments.find((entry) => entry.dataset_id === id)?.dataset_name
    ?? id;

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

  useEffect(() => {
    if (!requestedDatasetId || !datasets) return;
    const frame = window.requestAnimationFrame(() => {
      requestedDataset.current?.scrollIntoView({ block: "nearest" });
      requestedDataset.current?.querySelector("button")?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [requestedDatasetId, datasets]);

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const project: AgentProject = {
        name: name.trim(),
        description: description.trim(),
        rules: lines(rules),
        tools: lines(tools).map((line) => {
          const definition = /^([^:：]+)[:：](.+)$/.exec(line);
          if (!definition) throw new Error("请按「工具名：用途、参数」的格式填写工具。");
          return { name: definition[1].trim(), description: definition[2].trim() };
        }),
      };
      const draft = await generateDatasetDraft(project, categories, count);
      setReview({ project, model: draft.generator_model, cases: draft.cases.map((item, index) => editCase(item, index + 1)) });
      setDatasetName(`${project.name.slice(0, 112)}评测集 v1`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!review) return;
    setBusy(true);
    setError("");
    try {
      const cases = review.cases.map(({ key, ...item }) => ({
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
      const version = await publishGeneratedDataset(datasetName.trim(), review.project, {
        cases, generator_model: review.model,
      });
      setDatasets((items) => [
        { name: datasetName.trim(), project_name: review.project.name, ...version },
        ...(items ?? []).filter((item) => item.dataset_id !== version.dataset_id),
      ]);
      setNotice(`已保存 ${datasetName.trim()}，共 ${cases.length} 条用例。`);
      setReview(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="panel dataset-workshop">
      <div className="dataset-layout">
        <section className="dataset-card" aria-labelledby="dataset-workshop-title">
          <h2 id="dataset-workshop-title">生成测试集</h2>
          {review ? (
            <form onSubmit={publish} className="dataset-fields" onInvalidCapture={(event) => {
              const details = (event.target as HTMLElement).closest("details");
              if (details) details.open = true;
            }}>
              <p>审查 {review.project.name} 的 {review.cases.length} 条用例，确认任务、预期结果和引用依据。</p>
              <fieldset className="dataset-fields" disabled={busy}>
                {review.cases.map((item) => (
                  <CaseEditor key={item.key} item={item} rules={review.project.rules}
                    onChange={(next) => setReview({ ...review, cases: review.cases.map((row) => row.key === item.key ? next : row) })}
                    onRemove={() => setReview({ ...review, cases: review.cases.filter((row) => row.key !== item.key) })}
                  />
                ))}
                <label>测试集名称<input required maxLength={120} value={datasetName} onChange={(e) => setDatasetName(e.target.value)} /></label>
                <div className="dataset-actions">
                  <button className="dataset-primary" type="submit" disabled={!review.cases.length}>{busy ? "正在保存…" : "保存版本"}</button>
                  <button className="dataset-secondary" type="button" onClick={() => { setError(""); setReview(null); }}>返回项目信息</button>
                </div>
              </fieldset>
            </form>
          ) : (
            <form onSubmit={generate} className="dataset-fields">
              <p>提供项目能力和规则，生成可以逐条核对和评分的用例。</p>
              <fieldset className="dataset-fields" disabled={busy}>
                <label>Agent 项目名<input required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></label>
                <label>项目说明<textarea required maxLength={10000} rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Agent 服务的用户、能处理的任务和运行方式" /></label>
                <label>工具定义<textarea rows={3} value={tools} onChange={(e) => setTools(e.target.value)} placeholder="每行一个工具，格式为「工具名：用途、参数」" /></label>
                <label>项目规则与参考事实<textarea required rows={4} value={rules} onChange={(e) => setRules(e.target.value)} placeholder="每行一条可用于判定答案的规则或资料事实" /></label>
                <div className="dataset-columns">
                  <fieldset className="dataset-options">
                    <legend>覆盖场景</legend>
                    {Object.entries(CASE_CATEGORIES).map(([key, label]) => {
                      const category = key as CaseCategory;
                      return <label key={key}><input type="checkbox" checked={categories.includes(category)} onChange={(e) =>
                        setCategories(e.target.checked ? [...categories, category] : categories.filter((item) => item !== category))
                      } />{label}</label>;
                    })}
                  </fieldset>
                  <label>用例数量<input required type="number" min={Math.max(1, categories.length)} max={20} value={count || ""} onChange={(e) => setCount(Number(e.target.value))} /></label>
                </div>
                <div className="dataset-actions">
                  <button className="dataset-primary" type="submit" disabled={!categories.length}>{busy ? "正在生成…" : "生成用例"}</button>
                </div>
              </fieldset>
            </form>
          )}
          {error && <p role="alert" className="dataset-error">{error}</p>}
          {notice && <p role="status">{notice}</p>}
        </section>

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
      </div>
    </article>
  );
}
