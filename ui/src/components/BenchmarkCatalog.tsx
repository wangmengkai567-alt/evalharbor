import { useState } from "react";
import { benchmarkStatus, type Capabilities } from "../api/benchmarkRuns";
import type { ExperimentSummary } from "../api/types";
import { benchExperiments, benchKey, benchmarkDisplayName, CATS, type BenchDiff, type Benchmark } from "../data/benchmarks";
import { BenchmarkTree } from "./BenchmarkTree";
import { ConsoleIcon } from "./ConsoleIcon";

interface Props {
  benchmarks: Benchmark[];
  experiments: ExperimentSummary[];
  selectedKey: string | null;
  runnable: Set<string> | null;
  capabilities: Capabilities | null;
  optionsError: string;
  onRefresh: () => void;
  onOpen: (dataset: string) => void;
  onView: (experiment: string) => void;
}

const FILTERS = [
  { key: "all", label: "全部基准" },
  { key: "runnable", label: "可运行" },
  { key: "history", label: "有历史实验" },
] as const;

const DIFF_LABELS: Record<BenchDiff, string> = {
  found: "基础",
  med: "中等",
  hard: "困难",
  front: "前沿",
};

export function BenchmarkCatalog({ benchmarks, experiments, selectedKey, runnable, capabilities, optionsError, onRefresh, onOpen, onView }: Props) {
  const [filter, setFilter] = useState<typeof FILTERS[number]["key"]>("all");
  const [query, setQuery] = useState("");
  const [timeline, setTimeline] = useState(false);
  const term = query.trim().toLocaleLowerCase();
  const entries = benchmarks.map((benchmark) => ({
    benchmark,
    id: benchKey(benchmark),
    capability: capabilities?.benchmarks[benchKey(benchmark)],
    name: benchmarkDisplayName(benchmark),
    runnable: runnable?.has(benchKey(benchmark)) ?? false,
    history: benchExperiments(benchmark, experiments),
  }));
  const visible = entries.filter((entry) => (filter === "all" || (filter === "runnable" ? entry.runnable : entry.history.length > 0))
    && `${entry.name} ${entry.id} ${entry.benchmark.name} ${entry.benchmark.aliases?.join(" ") ?? ""}`.toLocaleLowerCase().includes(term));

  return (
    <div className="console-page benchmark-catalog">
      <div className="console-page-heading">
        <div><h1>评测任务</h1><p>选择一个基准开始网页评测，或查看已有实验结果。</p></div>
        <div className="catalog-actions">
          <button type="button" className="console-secondary" disabled={!capabilities && !optionsError} onClick={onRefresh}>
            {optionsError ? "重试" : capabilities ? "刷新状态" : "正在检查…"}
          </button>
          <button type="button" className="console-secondary" aria-pressed={timeline} onClick={() => setTimeline(!timeline)}>
            <ConsoleIcon name={timeline ? "tasks" : "calendar"} size={18} />
            {timeline ? "返回任务列表" : "按年份浏览"}
          </button>
        </div>
      </div>
      {optionsError && <p className="console-alert" role="alert">状态待确认。{optionsError} 可继续浏览基准详情与历史实验。</p>}
      {capabilities && !runnable?.size && <p className="console-alert" role="status">
        当前没有可运行的基准。{!capabilities.model_ready
          ? capabilities.guidance.model_missing : "请打开基准详情核对缺失条件。"}
      </p>}
      {timeline ? (
        <div className="dashboard-card catalog-timeline">
          <BenchmarkTree benchmarks={benchmarks} experiments={experiments} selectedKey={selectedKey} runnableBenchmarks={runnable} onOpenBenchmark={onOpen} />
        </div>
      ) : (
        <div className="dashboard-card catalog-list">
          <div className="catalog-toolbar">
            <div className="catalog-filters" role="group" aria-label="筛选基准">
              {FILTERS.map(({ key, label }) => (
                <button type="button" key={key} onClick={() => setFilter(key)} aria-pressed={filter === key}>
                  {label}<small>{key === "all" ? entries.length : key === "runnable" ? runnable?.size ?? "—" : entries.filter((entry) => entry.history.length).length}</small>
                </button>
              ))}
            </div>
            <label className="catalog-search">
              <ConsoleIcon name="search" size={17} />
              <input aria-label="搜索基准" value={query} onChange={(event) => setQuery(event.currentTarget.value)} placeholder="搜索基准名称" />
            </label>
          </div>
          <div className="catalog-table" role="table" aria-label="基准列表">
            <div className="catalog-head" role="row">
              <span aria-hidden="true" className="dashboard-icon" />
              <span role="columnheader">基准</span>
              <span role="columnheader">分类</span>
              <span role="columnheader">难度</span>
              <span role="columnheader">年份</span>
              <span role="columnheader">运行能力</span>
              <span role="columnheader">实验</span>
              <span role="columnheader" className="catalog-head-actions">操作</span>
            </div>
            <ul className="catalog-items" role="rowgroup">
              {visible.map(({ id, name, benchmark, capability, runnable: canRun, history }) => (
                <li key={id} role="row">
                  <span className="dashboard-icon dashboard-icon--target" aria-hidden="true"><ConsoleIcon name="target" size={21} /></span>
                  <div className="catalog-item-name" role="cell">
                    <button type="button" aria-label={`查看${name}的基准详情`} onClick={() => onOpen(id)}>{name}</button>
                    <small>{benchmark.name === name ? benchmark.key ?? id : benchmark.name}</small>
                  </div>
                  <span className="catalog-cell" role="cell">{benchmark.cat === undefined ? "—" : CATS[benchmark.cat]}</span>
                  <span className="catalog-cell" role="cell">
                    <span className={`catalog-diff d-${benchmark.diff}`}>{DIFF_LABELS[benchmark.diff]}</span>
                  </span>
                  <span className="catalog-cell catalog-num" role="cell">{benchmark.year}</span>
                  <div className="catalog-status" role="cell">
                    <span className={`catalog-pill${canRun ? " can-run" : ""}`}>{benchmarkStatus(capability)}</span>
                  </div>
                  <span className="catalog-cell catalog-num" role="cell">{history.length ? `${history.length} 场` : "—"}</span>
                  <div className="catalog-actions" role="cell">
                    {history[0] && <button type="button" className="console-secondary" onClick={() => onView(history[0].id)}>查看结果</button>}
                    {canRun
                      ? <button type="button" className="console-primary" onClick={() => onOpen(id)}><ConsoleIcon name="play" size={16} />运行测试</button>
                      : <button type="button" className="console-link" onClick={() => onOpen(id)}>基准详情 <ConsoleIcon name="arrow" size={15} /></button>}
                  </div>
                </li>
              ))}
            </ul>
          </div>
          {!visible.length && <p className="console-empty">{filter === "runnable" && !runnable ? optionsError ? "可运行状态暂时不可用，可浏览全部基准。" : "正在加载可运行基准…" : "没有符合条件的基准。"}</p>}
        </div>
      )}
    </div>
  );
}
