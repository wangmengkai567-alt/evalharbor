import { useState, type FormEvent } from "react";
import {
  CASE_CATEGORIES, generateDatasetDraft, type AgentProject, type CaseCategory,
  type DatasetDraft, type PublishedDataset,
} from "../api/generatedDatasets";
import type { ProfileChoice } from "../api/modelProfiles";
import { ProfileSelect, useProfiles } from "./ProfileSelect";
import { DatasetReview } from "./DatasetReview";

const lines = (text: string) => text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);

export function DatasetGenerator({ active, onPublish }: { active: boolean; onPublish: (dataset: PublishedDataset) => void }) {
  const profiles = useProfiles(active);
  const [generator, setGenerator] = useState<ProfileChoice>();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [tools, setTools] = useState("");
  const [rules, setRules] = useState("");
  const [categories, setCategories] = useState<CaseCategory[]>(["normal", "edge"]);
  const [count, setCount] = useState(6);
  const [review, setReview] = useState<{ project: AgentProject; draft: DatasetDraft } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!generator) return;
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
      const draft = await generateDatasetDraft(project, categories, count, generator);
      setReview({ project, draft });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }

  if (review) return (
    <DatasetReview {...review}
      onBack={() => setReview(null)}
      onPublish={(dataset, size) => {
        onPublish(dataset);
        setNotice(`已保存 ${dataset.name}，共 ${size} 条用例。`);
        setReview(null);
      }}
    />
  );

  return (
    <>
      <form onSubmit={generate} className="dataset-fields">
        <p>提供项目能力和规则，生成可以逐条核对和评分的用例。</p>
        <fieldset className="dataset-fields" disabled={busy}>
          <ProfileSelect state={profiles} purpose="generator" value={generator} onChange={setGenerator} />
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
            <button className="dataset-primary" type="submit" disabled={!categories.length || !generator}>{busy ? "正在生成…" : "生成用例"}</button>
          </div>
        </fieldset>
      </form>
      {error && <p role="alert" className="dataset-error">{error}</p>}
      {notice && <p role="status">{notice}</p>}
    </>
  );
}
