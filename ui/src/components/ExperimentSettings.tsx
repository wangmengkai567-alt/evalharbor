import { useState } from "react";
import type { BenchmarkCapability, BudgetKey, Budgets, RunSnapshot } from "../api/benchmarkRuns";
import { datasetVersionLabel } from "../api/generatedDatasets";
import "../styles/experimentSettings.css";

export const budgets: { key: BudgetKey; label: string; unit: string; scope: string; decimal?: boolean }[] = [
  { key: "concurrency", label: "并发数", unit: "条", scope: "同时执行的样本数" },
  { key: "timeout", label: "单任务超时", unit: "秒", scope: "单个样本的执行时间" },
  { key: "run_deadline", label: "总截止时间", unit: "秒", scope: "单次智能体运行的全部轮次", decimal: true },
  { key: "max_turns", label: "最大轮次", unit: "轮", scope: "每条样本的轮次或工具调用" },
  { key: "max_tokens", label: "输出 Token 上限", unit: "Token", scope: "每次模型调用的输出" },
  { key: "llm_timeout", label: "模型调用超时", unit: "秒", scope: "单次模型请求", decimal: true },
];

export function readSettings(form: HTMLFormElement) {
  const data = new FormData(form);
  const value = (name: string) => String(data.get(name) ?? "").trim() || undefined;
  const filters = (name: string) => value(name)?.split(/[,，\s]+/).filter(Boolean);
  const limits: Budgets = {};
  for (const { key } of budgets) {
    const input = value(key);
    if (input) limits[key] = Number(input);
  }
  return {
    ...limits,
    n: value("n") ? Number(value("n")) : "all" as const,
    project_name: value("project_name"),
    sample_seed: value("sample_seed"),
    domain: value("domain"),
    task_ids: filters("task_ids"),
    exclude_categories: filters("exclude_categories"),
  };
}

export function ExperimentSettings({ capability }: { capability: BenchmarkCapability }) {
  const [all, setAll] = useState(false);
  return <>
    <label>项目名
      <input name="project_name" maxLength={200} placeholder="留空自动生成" />
    </label>
    <div className="experiment-fields">
      <label>样本选择
        <select value={all ? "all" : "random"} onChange={(e) => setAll(e.target.value === "all")}>
          <option value="random">指定数量 · 随机无放回</option>
          <option value="all">全部样本（{capability.samples} 条）</option>
        </select>
      </label>
      {!all && <label>样本数
        <input name="n" type="number" required min={1} max={capability.samples ?? undefined} defaultValue="1" />
      </label>}
    </div>
    {!all && <label>随机种子
      <input name="sample_seed" inputMode="numeric" maxLength={19} pattern="[0-9]+" placeholder="留空自动生成，预览时可查看" />
      <small>0 至 9223372036854775807，同一数据版本和种子可复现采样。</small>
    </label>}
    {capability.domains.length > 0 && <label>业务领域
      <select name="domain">{capability.domains.map((d) => <option key={d}>{d}</option>)}</select>
    </label>}
    {capability.task_filters && <div className="experiment-fields">
      <label>指定任务 ID<input name="task_ids" placeholder="多个 ID 用逗号分隔" /></label>
      <label>排除类别<input name="exclude_categories" placeholder="与指定任务互斥" /></label>
    </div>}
    <details className="experiment-advanced">
      <summary>高级设置 · 并发、超时与模型预算</summary>
      <p>整数须为正数，超时与截止时间须大于 0。留空沿用服务端设置。单任务超时与智能体截止时间以先到者为准，整批任务最长 6 小时。</p>
      <div className="experiment-fields">
        {budgets.map(({ key, label, unit, scope, decimal }) => <label key={key}>
          {label}（{unit}）
          <input name={key} type="number" min={decimal ? undefined : 1}
            onInput={({ currentTarget: el }) => el.setCustomValidity(el.value && el.valueAsNumber <= 0 ? "请输入正数" : "")} step={decimal ? "any" : 1}
            max={decimal ? undefined : Number.MAX_SAFE_INTEGER}
            placeholder={decimal ? "大于 0，可填小数" : "正整数"} />
          <small>{scope}</small>
        </label>)}
      </div>
    </details>
  </>;
}

function origin(source?: string) {
  if (source?.startsWith("env:")) return "环境 · " + source.slice(4);
  switch (source) {
    case "benchmark": return "基准默认值";
    case "runner": return "执行器默认值";
    case "cli": return "显式设置";
    case "auto": return "自动生成";
    case "dataset": return "测试集";
  }
}

export function RunParameters({ data }: { data: RunSnapshot }) {
  const row = (label: string, value: string | number, source?: string) => (
    <div key={label}><dt>{label}</dt><dd>{value}</dd><dd>{source}</dd></div>
  );
  const version = data.actual_version_id ?? data.requested_dataset_version_id;
  return <dl className="experiment-summary">
    {row("项目名", data.project_name ?? "—", origin(data.project_source))}
    {row(data.agent_adapter_id ? "适配器" : "框架", data.agent, data.agent_adapter_id ?? "所选框架")}
    {row("被测模型", data.model_profile?.model ?? data.model ?? "由适配器决定",
      data.model_profile && data.model_profile.name + " · v" + data.model_profile.version)}
    {data.judge_profile && row("裁判模型", data.judge_profile.model, data.judge_profile.name + " · v" + data.judge_profile.version)}
    {version && row("数据版本", datasetVersionLabel(version), data.actual_version_id ? "实际运行" : "所选版本")}
    {data.data_source && row("样本来源", data.data_source, "本地数据")}
    {row("采样", data.selected_n + " / " + data.available_n + " 条", data.sampling_strategy === "all" ? "全部样本" : data.sampling_strategy === "replay" ? "按原样本 ID" : "随机无放回")}
    {data.sample_seed && row("随机种子", data.sample_seed, origin(data.seed_source))}
    {data.domain && row("业务领域", data.domain)}
    {data.task_ids && row("指定任务", data.task_ids.join("、"))}
    {data.exclude_categories && row("排除类别", data.exclude_categories.join("、"))}
    {budgets.map(({ key, label, unit }) => data[key] != null && row(label, data[key] + " " + unit, origin(data.budget_sources?.[key])))}
    {data.judge_timeout && row("评分超时", data.judge_timeout + " 秒", "执行器默认值")}
    {row("主评分器", data.primary_metric ?? "—", "版本 " + data.grading_version)}
  </dl>;
}
