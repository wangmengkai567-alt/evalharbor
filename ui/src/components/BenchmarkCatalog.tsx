import { useState } from "react";
import type { ExperimentSummary } from "../api/types";
import { benchExperiments, benchKey, benchmarkDisplayName, CATS, type Benchmark } from "../data/benchmarks";
import { BenchmarkTree } from "./BenchmarkTree";
import { ConsoleIcon } from "./ConsoleIcon";

interface Props {
  benchmarks: Benchmark[];
  experiments: ExperimentSummary[];
  selectedKey: string | null;
  runnable: Set<string> | null;
  optionsError: string;
  onOpen: (dataset: string) => void;
  onView: (experiment: string) => void;
}

const FILTERS = [
  { key: "runnable", label: "可运行" },
  { key: "history", label: "已有结果" },
  { key: "all", label: "全部基准" },
] as const;

export function BenchmarkCatalog({ benchmarks, experiments, selectedKey, runnable, optionsError, onOpen, onView }: Props) {
  const [filter, setFilter] = useState<typeof FILTERS[number]["key"]>("runnable");
  const [query, setQuery] = useState("");
  const [timeline, setTimeline] = useState(false);
  const term = query.trim().toLocaleLowerCase();
  const entries = benchmarks.map((benchmark) => ({
    benchmark,
    id: benchKey(benchmark),
    name: benchmarkDisplayName(benchmark),
    runnable: runnable?.has(benchKey(benchmark)) ?? false,
    history: benchExperiments(benchmark, experiments),
  }));
  const visible = entries.filter((entry) => (filter === "all" || (filter === "runnable" ? entry.runnable : entry.history.length > 0))
    && `${entry.name} ${entry.id} ${entry.benchmark.name}`.toLocaleLowerCase().includes(term));

  return (
    <div className="console-page benchmark-catalog">
      <div className="console-page-heading">
        <div><h1>评测任务</h1><p>选择一个基准开始网页评测，或查看已有实验结果。</p></div>
        <button type="button" className="console-secondary" aria-pressed={timeline} onClick={() => setTimeline(!timeline)}>
          <ConsoleIcon name={timeline ? "tasks" : "calendar"} size={18} />
          {timeline ? "返回任务列表" : "按年份浏览"}
        </button>
      </div>
      {optionsError && <p className="console-alert" role="alert">无法读取可运行基准。{optionsError}</p>}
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
          <ul className="catalog-items">
            {visible.map(({ id, name, benchmark, runnable: canRun, history }) => (
              <li key={id}>
                <span className="dashboard-icon dashboard-icon--target"><ConsoleIcon name="target" size={21} /></span>
                <div className="catalog-item-name">
                  <button type="button" aria-label={`查看${name}的基准详情`} onClick={() => onOpen(id)}>{name}</button>
                  <small>{[benchmark.name === name ? null : benchmark.name, benchmark.cat === undefined ? null : CATS[benchmark.cat], benchmark.year].filter(Boolean).join(" · ")}</small>
                </div>
                <div className="catalog-status">
                  <span className={`catalog-pill${canRun ? " can-run" : ""}`}>{runnable ? canRun ? "可运行" : "网页暂不支持" : "运行能力待确认"}</span>
                  <small>{history.length ? `${history.length} 场实验` : "暂无结果"}</small>
                </div>
                <div className="catalog-actions">
                  {history[0] && <button type="button" className="console-secondary" onClick={() => onView(history[0].id)}>查看结果</button>}
                  {canRun
                    ? <button type="button" className="console-primary" onClick={() => onOpen(id)}><ConsoleIcon name="play" size={16} />运行测试</button>
                    : <button type="button" className="console-link" onClick={() => onOpen(id)}>基准详情 <ConsoleIcon name="arrow" size={15} /></button>}
                </div>
              </li>
            ))}
          </ul>
          {!visible.length && <p className="console-empty">{filter === "runnable" && !runnable ? optionsError ? "可运行状态暂时不可用，可浏览全部基准。" : "正在加载可运行基准…" : "没有符合条件的基准。"}</p>}
        </div>
      )}
    </div>
  );
}
