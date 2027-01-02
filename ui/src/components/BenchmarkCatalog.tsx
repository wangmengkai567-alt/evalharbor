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
  onConfigureModel: () => void;
  onOpen: (dataset: string) => void;
  onView: (experiment: string) => void;
}

const categoryIcons = ["code", "spark", "book", "settings"] as const;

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

export function BenchmarkCatalog({ benchmarks, experiments, selectedKey, runnable, capabilities, optionsError, onRefresh, onConfigureModel, onOpen, onView }: Props) {
  const [filter, setFilter] = useState<typeof FILTERS[number]["key"]>("all");
  const [category, setCategory] = useState("");
  const [query, setQuery] = useState("");
  const [timeline, setTimeline] = useState(false);
  const term = query.trim().toLocaleLowerCase();
  const waitingForRunnable = filter === "runnable" && !runnable && !optionsError;
  const filtered = filter !== "all" || Boolean(term || category);
  const entries = benchmarks.map((benchmark) => ({
    benchmark,
    id: benchKey(benchmark),
    capability: capabilities?.benchmarks[benchKey(benchmark)],
    name: benchmarkDisplayName(benchmark),
    runnable: runnable?.has(benchKey(benchmark)) ?? false,
    history: benchExperiments(benchmark, experiments),
  }));
  const runnableCount = runnable ? entries.filter((entry) => entry.runnable).length : null;
  const historyCount = entries.filter((entry) => entry.history.length).length;
  const visible = entries.filter((entry) => (filter === "all" || (filter === "runnable" ? entry.runnable : entry.history.length > 0))
    && (!category || String(entry.benchmark.cat) === category)
    && `${entry.name} ${entry.id} ${entry.benchmark.name} ${entry.benchmark.aliases?.join(" ") ?? ""}`.toLocaleLowerCase().includes(term))
    .sort((a, b) => Number(b.runnable) - Number(a.runnable));

  function clearFilters() {
    setFilter("all");
    setQuery("");
    setCategory("");
  }

  return (
    <div className="console-page benchmark-catalog">
      <div className="console-page-heading">
        <h1>评测任务</h1>
        <div className="catalog-actions">
          <button type="button" className="console-secondary" disabled={!capabilities && !optionsError} onClick={onRefresh}>
            <ConsoleIcon name="refresh" size={16} />
            {optionsError ? "重试" : capabilities ? "刷新状态" : "正在检查…"}
          </button>
          <button type="button" className="console-secondary" aria-pressed={timeline} onClick={() => setTimeline(!timeline)}>
            <ConsoleIcon name={timeline ? "tasks" : "calendar"} size={18} />
            {timeline ? "返回任务列表" : "按年份浏览"}
          </button>
        </div>
      </div>
      {optionsError && <p className="console-alert" role="alert">状态待确认。{optionsError} 可继续浏览基准详情与历史实验。</p>}
      {capabilities && runnableCount === 0 && <p className="console-alert" role="status">
        {capabilities.model_ready ? "当前没有可运行的基准，请打开基准详情核对缺失条件。" : <>
          尚未配置可用的被测模型。<button className="console-link" type="button" onClick={onConfigureModel}>去配置模型</button>
        </>}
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
                <button type="button" key={key} className="console-tab" onClick={() => setFilter(key)} aria-pressed={filter === key}>
                  {label}<small>{key === "all" ? entries.length : key === "runnable" ? runnableCount ?? "—" : historyCount}</small>
                </button>
              ))}
            </div>
            <select className="catalog-category" aria-label="基准分类" value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">全部分类</option>
              {CATS.map((name, index) => <option key={name} value={index}>{name}</option>)}
            </select>
            <label className="catalog-search">
              <ConsoleIcon name="search" size={17} />
              <input type="search" aria-label="搜索基准" value={query} onChange={(event) => setQuery(event.currentTarget.value)} placeholder="搜索基准名称" />
            </label>
          </div>
          {filtered && visible.length > 0 && <p className="catalog-match-count" role="status">显示 {visible.length} 项基准
            <button type="button" className="console-link" onClick={clearFilters}>清除筛选</button>
          </p>}
          <div className="catalog-table" role="table" aria-label="基准列表">
            <div className="catalog-head" role="row">
              <span role="columnheader">基准</span>
              <span role="columnheader">运行能力</span>
              <span role="columnheader" className="catalog-head-actions">操作</span>
            </div>
            <ul className="catalog-items" role="rowgroup">
              {visible.map(({ id, name, benchmark, capability, runnable: canRun, history }) => (
                <li key={id} role="row">
                  <div className="catalog-item-name" role="cell">
                    <span className="catalog-category-icon" data-category={benchmark.cat}>
                      <ConsoleIcon name={benchmark.cat === undefined ? "target" : categoryIcons[benchmark.cat]} />
                    </span>
                    <div className="catalog-benchmark-title">
                      <button type="button" aria-label={`查看${name}的基准详情`} onClick={() => onOpen(id)}>{name}</button>
                      <small className={benchmark.name === name ? "numeric" : undefined}>{benchmark.name === name ? benchmark.key ?? id : benchmark.name}</small>
                    </div>
                    <div className="catalog-benchmark-meta">
                      {benchmark.cat !== undefined && <span>{CATS[benchmark.cat]}</span>}
                      <span className={`catalog-diff d-${benchmark.diff}`}>{DIFF_LABELS[benchmark.diff]}</span>
                      <span className="numeric">{benchmark.year} 年</span>
                      <span className="numeric">{history.length} 场实验</span>
                    </div>
                  </div>
                  <div className="catalog-readiness" role="cell">
                    <span className={`catalog-pill${canRun ? " can-run" : ""}`}>{benchmarkStatus(capability)}</span>
                    {capability && Object.keys(capability.combinations).length > 0 && <small>
                      {capability.available.length} / {Object.keys(capability.combinations).length} 个框架可运行
                    </small>}
                  </div>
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
          {!visible.length && <p className="console-empty" role="status">
            {waitingForRunnable ? "正在加载可运行基准…"
              : filter === "runnable" && !runnable ? "可运行状态暂时不可用。"
              : filtered ? "没有符合筛选条件的基准。" : "暂无基准。"}
            {filtered && !waitingForRunnable && <button type="button" className="console-link" onClick={clearFilters}>清除筛选</button>}
          </p>}
        </div>
      )}
    </div>
  );
}
