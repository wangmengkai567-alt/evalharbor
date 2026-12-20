import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { DatasetSummary } from "../api/experiments";
import type { ExperimentSummary } from "../api/types";
import { benchKey, benchmarkDisplayName, type Benchmark } from "../data/benchmarks";
import { useReducedMotion } from "../hooks/useReducedMotion";
import { PAGE_LABELS, type ConsolePage, type Navigate } from "../navigation";
import { ConsoleIcon, type ConsoleIconName } from "./ConsoleIcon";
import { runLabel } from "./TraceControls";

const NAVIGATION: { page: ConsolePage; icon: ConsoleIconName }[] = [
  { page: "home", icon: "home" },
  { page: "tasks", icon: "tasks" },
  { page: "experiments", icon: "experiments" },
  { page: "trace", icon: "trace" },
  { page: "evaluation", icon: "evaluation" },
  { page: "datasets", icon: "datasets" },
  { page: "settings", icon: "settings" },
];

interface Props {
  page: ConsolePage;
  navigate: Navigate;
  /** owned by App so it can drive the element-scoped view transition */
  contentRef: RefObject<HTMLDivElement | null>;
  /** false when a view transition handles the swap, so the legacy entry animation stays off */
  pageEnter: boolean;
  benchmarks: Benchmark[];
  experiments: ExperimentSummary[];
  datasets: DatasetSummary[];
  onOpenBenchmark: (id: string) => void;
  children: ReactNode;
}

export function ConsoleShell({ page, navigate, contentRef, pageEnter, benchmarks, experiments, datasets, onOpenBenchmark, children }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const guide = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const reduced = useReducedMotion();
  const term = query.trim().toLocaleLowerCase();

  /* ── page transition (class restart, no remount) ───────────── */
  useEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    // a view transition owns the swap here — the legacy entry animation must not run,
    // otherwise its opacity:0 first frame would be captured as the new snapshot
    el.classList.remove("page-enter");
    if (!pageEnter || reduced) return;
    // force the animation to restart without touching React state
    void el.offsetWidth;
    el.classList.add("page-enter");
  }, [page, reduced, pageEnter, contentRef]);

  useEffect(() => {
    contentRef.current?.scrollTo(0, 0);
  }, [page, contentRef]);

  function openSearch() {
    if (dialog.current?.open) return;
    setQuery("");
    dialog.current?.showModal();
    search.current?.focus();
  }

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "k") return;
      if (document.querySelector("dialog[open]")) return;
      event.preventDefault();
      openSearch();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const tokens = term.split(/\s+/);
  const matches = (...fields: (string | undefined)[]) => {
    const searchable = fields.filter(Boolean).join(" ").toLocaleLowerCase();
    return tokens.every((token) => searchable.includes(token));
  };
  const results = [
    ...benchmarks.filter((item) => matches(benchmarkDisplayName(item), benchKey(item), item.name, ...(item.aliases ?? []))).slice(0, 5).map((item) => ({
      id: `benchmark-${benchKey(item)}`,
      icon: "tasks" as const,
      label: benchmarkDisplayName(item),
      detail: "基准测试",
      open: () => onOpenBenchmark(benchKey(item)),
    })),
    ...experiments.filter((item) => matches(item.dataset_name, item.name, item.id, runLabel(item))).slice(0, 4).map((item) => ({
      id: `experiment-${item.id}`,
      icon: "experiments" as const,
      label: item.name || item.dataset_name,
      detail: runLabel(item),
      open: () => navigate("evaluation", item.id),
    })),
    ...datasets.filter((item) => item.metadata?.source === "generated" && matches(item.name, item.id)).slice(0, 3).map((item) => ({
      id: `dataset-${item.id}`,
      icon: "datasets" as const,
      label: item.name ?? item.id,
      detail: "生成测试集",
      open: () => navigate("datasets", item.id),
    })),
  ];

  function selectResult(item: (typeof results)[number]) {
    dialog.current?.close();
    item.open();
  }

  return (
    <div className="console-shell" data-ink={page === "home" || page === "experiments" || page === "evaluation" || undefined}>
      <aside className="console-sidebar">
        <button type="button" className="console-brand" onClick={() => navigate("home")} aria-label="EvalHarbor 首页">
          <span className="console-brand-mark" aria-hidden="true" />
          <strong>EvalHarbor</strong>
        </button>
        <nav className="console-nav" aria-label="主导航">
          {NAVIGATION.map(({ page: target, icon }) => (
            <button key={target} type="button" aria-current={page === target ? "page" : undefined} onClick={() => navigate(target)}>
              <ConsoleIcon name={icon} />
              {PAGE_LABELS[target]}
            </button>
          ))}
        </nav>
        <button type="button" className="console-quick-eval" onClick={() => navigate("tasks")}>
          <strong>快速评测</strong><ConsoleIcon name="arrow" size={16} />
        </button>
      </aside>
      <div className={`console-main console-main--${page}`}>
        <header className="console-header">
          {(page === "home" || page === "experiments" || page === "evaluation") && (
            <span className="console-location"><ConsoleIcon name={page} size={16} />{PAGE_LABELS[page]}</span>
          )}
          <button type="button" className="console-search-trigger" onClick={openSearch} aria-label="搜索基准、实验和测试集">
            <ConsoleIcon name="search" size={18} />
            <span>搜索基准、实验和测试集</span>
            <kbd>Ctrl K</kbd>
          </button>
          <button type="button" className="console-header-action console-activity-trigger" aria-label="查看实验动态" title="实验动态" onClick={() => navigate("experiments")}><ConsoleIcon name="activity" /></button>
          <button type="button" className="console-header-action" aria-label="查看使用指南" title="使用指南" onClick={() => guide.current?.showModal()}><ConsoleIcon name="help" /></button>
        </header>
        <div ref={contentRef} className="console-content">{children}</div>
      </div>
      <dialog ref={guide} className="console-search-dialog console-guide" aria-labelledby="console-guide-title">
        <h2 id="console-guide-title">开始第一次评测</h2>
        <ol><li>进入「评测任务」，选一项可运行的基准。</li><li>点击「运行测试」，选择框架和样本数，再开始实验。</li><li>在「实验管理」打开这场实验，查看结果和执行轨迹。</li></ol>
        <div className="console-guide-actions">
          <button type="button" className="console-secondary" onClick={() => guide.current?.close()}>关闭</button>
          <button type="button" className="console-primary" onClick={() => {
            guide.current?.close();
            navigate("tasks");
          }}>前往评测任务</button>
        </div>
      </dialog>
      <dialog ref={dialog} className="console-search-dialog" aria-label="搜索评测工作台">
        <div className="console-search-field">
          <ConsoleIcon name="search" size={20} />
          <input ref={search} aria-label="搜索基准、实验和测试集" value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing || !term || !results.length) return;
              event.preventDefault();
              selectResult(results[0]);
            }} placeholder="搜索基准、实验和测试集" />
          <button type="button" className="console-icon-button" aria-label="关闭搜索" onClick={() => dialog.current?.close()}><ConsoleIcon name="close" size={18} /></button>
        </div>
        <ul className="console-search-results">
          {results.map((item) => (
            <li key={item.id}>
              <button type="button" onClick={() => selectResult(item)}>
                <ConsoleIcon name={item.icon} size={18} />
                <span><strong>{item.label}</strong><small>{item.detail}</small></span>
                <ConsoleIcon name="arrow" size={16} />
              </button>
            </li>
          ))}
        </ul>
        {!results.length && <p className="console-empty" role="status">
          没有找到匹配的项目。
          {query && <button type="button" className="console-link" onClick={() => {
            setQuery("");
            search.current?.focus();
          }}>清空搜索</button>}
        </p>}
      </dialog>
    </div>
  );
}
