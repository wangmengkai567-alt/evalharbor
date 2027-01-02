import { useState } from "react";
import type { BenchmarkCapability, BudgetKey, Budgets, RunSnapshot } from "../api/benchmarkRuns";
import { datasetVersionLabel } from "../api/generatedDatasets";
import "../styles/experimentSettings.css";

export const budgets: { key: BudgetKey; label: string; unit: string; scope: string }[] = [
  { key: "concurrency", label: "并发数", unit: "条", scope: "同时执行的样本数" },
  { key: "timeout", label: "单任务超时", unit: "秒", scope: "单个样本的执行时间" },
];

export function readSettings(form: HTMLFormElement) {
  const data = new FormData(form);
  const value = (name: string) => String(data.get(name) ?? "").trim() || undefined;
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
    <details className="experiment-advanced">
      <summary>高级设置 · 并发与超时</summary>
      <p>请输入正整数，留空使用执行器默认值。整批任务最长 6 小时。</p>
      <div className="experiment-fields">
        {budgets.map(({ key, label, unit, scope }) => <label key={key}>
          {label}（{unit}）
          <input name={key} type="number" min={1} step={1} max={Number.MAX_SAFE_INTEGER} placeholder="正整数" />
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
    {row("智能体", data.agent, data.agent_adapter_version ? "v" + data.agent_adapter_version : undefined)}
    {data.judge_profile && row("裁判模型", data.judge_profile.model, data.judge_profile.name + " · v" + data.judge_profile.version)}
    {version && row("数据版本", datasetVersionLabel(version), data.actual_version_id ? "实际运行" : "所选版本")}
    {data.data_source && row("样本来源", data.data_source, "本地数据")}
    {row("采样", data.selected_n + " / " + data.available_n + " 条", data.sampling_strategy === "all" ? "全部样本" : data.sampling_strategy === "replay" ? "按原样本 ID" : "随机无放回")}
    {data.sample_seed && row("随机种子", data.sample_seed, origin(data.seed_source))}
    {budgets.map(({ key, label, unit }) => data[key] != null && row(label, data[key] + " " + unit, origin(data.budget_sources?.[key])))}
    {data.judge_timeout && row("评分超时", data.judge_timeout + " 秒", "执行器默认值")}
    {row("主评分器", data.primary_metric ?? "—", "版本 " + data.grading_version)}
  </dl>;
}
