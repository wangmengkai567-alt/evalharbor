import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import type { DatasetSummary } from "../api/experiments";
import type { ExperimentSummary } from "../api/types";
import { benchKey, benchmarkDisplayName, type Benchmark } from "../data/benchmarks";
import { useReducedMotion } from "../hooks/useReducedMotion";
import { PAGE_LABELS, WORKSPACE_PAGES, type ConsolePage, type Navigate } from "../navigation";
import { ConsoleIcon, type ConsoleIconName } from "./ConsoleIcon";
import { runLabel } from "./TraceControls";

const NAVIGATION: { page: ConsolePage; icon: ConsoleIconName }[] = [
  { page: "home", icon: "home" },
  ...WORKSPACE_PAGES.map((page) => ({ page, icon: page === "datasets" ? "agent" as const : page })),
];

interface Props {
  page: ConsolePage;
  syncState: "ready" | "loading" | "error";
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

export function ConsoleShell({ page, syncState, navigate, contentRef, pageEnter, benchmarks, experiments, datasets, onOpenBenchmark, children }: Props) {
  const drawer = useRef<HTMLDialogElement>(null);
  const [collapsed, setCollapsed] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const guide = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const searchInvoker = useRef<HTMLElement | null>(null);
  const activeOption = useRef<HTMLLIElement>(null);
  const listId = useId();
  const [query, setQuery] = useState("");
  const [activeResultId, setActiveResultId] = useState<string>();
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
    searchInvoker.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setQuery("");
    setActiveResultId(undefined);
    dialog.current?.showModal();
    dialog.current?.querySelector('[role="listbox"]')?.scrollTo(0, 0);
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

  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 901px)");
    const close = () => drawer.current?.close();
    desktop.addEventListener("change", close);
    return () => desktop.removeEventListener("change", close);
  }, []);

  const tokens = term.split(/\s+/);
  const matches = (...fields: (string | undefined)[]) => {
    const searchable = fields.filter(Boolean).join(" ").toLocaleLowerCase();
    return tokens.every((token) => searchable.includes(token));
  };
  const results = [
    ...NAVIGATION.filter(({ page }) => matches(PAGE_LABELS[page], page)).map(({ page, icon }) => ({
      id: "page-" + page,
      icon,
      label: PAGE_LABELS[page],
      kind: "页面",
      detail: undefined,
      open: () => navigate(page),
    })),
    ...benchmarks.filter((item) => matches(benchmarkDisplayName(item), benchKey(item), item.name, ...(item.aliases ?? []))).slice(0, 5).map((item) => ({
      id: `benchmark-${benchKey(item)}`,
      icon: "tasks" as const,
      label: benchmarkDisplayName(item),
      kind: "基准",
      detail: item.name === benchmarkDisplayName(item) ? undefined : item.name,
      open: () => onOpenBenchmark(benchKey(item)),
    })),
    ...experiments.filter((item) => matches(item.dataset_name, item.name, item.id, runLabel(item))).slice(0, 4).map((item) => ({
      id: `experiment-${item.id}`,
      icon: "experiments" as const,
      label: item.name || item.dataset_name,
      kind: "实验",
      detail: runLabel(item),
      open: () => navigate("evaluation", item.id),
    })),
    ...datasets.filter((item) => item.metadata?.source === "generated" && matches(item.name, item.id)).slice(0, 3).map((item) => ({
      id: `dataset-${item.id}`,
      icon: "datasets" as const,
      label: item.name ?? item.id,
      kind: "测试集",
      detail: undefined,
      open: () => navigate("datasets", item.id),
    })),
  ];

  const selectedIndex = results.findIndex(({ id }) => id === activeResultId);
  const activeIndex = selectedIndex >= 0 ? selectedIndex : term && results.length ? 0 : -1;
  const activeResult = results[activeIndex];

  useEffect(() => {
    if (activeResultId) activeOption.current?.scrollIntoView({ block: "nearest" });
  }, [activeResultId]);

  function selectResult(item: (typeof results)[number]) {
    searchInvoker.current = null;
    dialog.current?.close();
    item.open();
  }

  function go(target: ConsolePage) {
    drawer.current?.close();
    navigate(target);
  }

  const sidebar = (
    <>
      <button type="button" className="console-brand" onClick={() => go("home")} aria-label="EvalHarbor 首页">
        <svg aria-hidden="true" width="36" height="36" viewBox="0 0 36 36">
          <path d="M17 2 3 25q7-5 14-2Z" fill="#3266f5" />
          <path d="M20 7v17q7 4 13-1Z" fill="#68b9ff" />
          <path d="M1 29q7-6 17-2t17-1c-4 8-11 9-18 6S6 29 1 31Z" fill="#2455ea" />
        </svg>
        <strong>EvalHarbor</strong>
      </button>
      <nav className="console-nav" aria-label="主导航">
        {NAVIGATION.map(({ page: target, icon }) => (
          <div key={target}>
            {target === "home" && <small>工作空间</small>}
            {target === "experiments" && <small>实验与分析</small>}
            {target === "settings" && <small>系统</small>}
            <button type="button" title={PAGE_LABELS[target]} aria-label={PAGE_LABELS[target]}
              aria-current={page === target ? "page" : undefined} onClick={() => go(target)}>
              <ConsoleIcon name={icon} />
              <span>{PAGE_LABELS[target]}</span>
            </button>
          </div>
        ))}
      </nav>
      <div className="console-sidebar-footer">
        <button type="button" onClick={() => { drawer.current?.close(); guide.current?.showModal(); }}
          title="使用指南" aria-label="使用指南"><ConsoleIcon name="book" /><span>使用指南</span></button>
        <span className="console-sync" data-state={syncState} role="status"
          title={syncState === "ready" ? "实验与测试集自动同步" : syncState === "loading" ? "正在连接工作区" : "工作区同步失败"}>
          <span>{syncState === "ready" ? "工作区已连接" : syncState === "loading" ? "正在连接…" : "同步失败"}</span>
        </span>
      </div>
    </>
  );

  return (
    <div className="console-shell" data-collapsed={collapsed}>
      <aside className="console-sidebar" id="desktop-navigation">{sidebar}</aside>
      <dialog ref={drawer} className="console-drawer" aria-label="导航菜单"
        onClick={(event) => { if (event.target === event.currentTarget) drawer.current?.close(); }}>
        <div className="console-sidebar">{sidebar}</div>
        <button className="console-header-action" aria-label="关闭导航" onClick={() => drawer.current?.close()}>
          <ConsoleIcon name="close" />
        </button>
      </dialog>
      <div className={`console-main console-main--${page}`}>
        <header className="console-header">
          <button type="button" className="console-header-action console-collapse" aria-controls="desktop-navigation"
            aria-expanded={!collapsed} aria-label={collapsed ? "展开侧栏" : "收起侧栏"} onClick={() => setCollapsed(!collapsed)}>
            <ConsoleIcon name="panel" />
          </button>
          <button type="button" className="console-header-action console-menu" aria-label="打开导航" aria-haspopup="dialog"
            onClick={() => drawer.current?.showModal()}><ConsoleIcon name="menu" /></button>
          <span className="console-location"><span>工作台</span><ConsoleIcon name="next" size={14} />{PAGE_LABELS[page]}</span>
          <button type="button" className="console-search-trigger" onClick={openSearch} aria-haspopup="dialog" aria-keyshortcuts="Control+K Meta+K" aria-label="搜索页面、基准、实验和测试集">
            <ConsoleIcon name="search" size={18} />
            <span>搜索页面、基准、实验和测试集</span>
            <kbd>Ctrl + K</kbd>
          </button>
          <button type="button" className="console-header-action console-activity-trigger" aria-label="查看实验动态" title="实验动态" onClick={() => navigate("experiments")}><ConsoleIcon name="activity" /></button>
          <button type="button" className="console-header-action" aria-label="查看使用指南" title="使用指南" onClick={() => guide.current?.showModal()}><ConsoleIcon name="help" /></button>
        </header>
        <div ref={contentRef} className="console-content">{children}</div>
      </div>
      <dialog ref={guide} className="console-search-dialog console-guide" aria-labelledby="console-guide-title">
        <h2 id="console-guide-title">开始第一次评测</h2>
        <ol><li>进入「评测任务」，选一项可运行的基准。</li><li>点击「运行测试」，选择已接入的智能体和样本数，再开始实验。</li><li>在「实验管理」打开这场实验，查看结果和执行轨迹。</li></ol>
        <div className="console-guide-actions">
          <button type="button" className="console-secondary" onClick={() => guide.current?.close()}>关闭</button>
          <button type="button" className="console-primary" onClick={() => {
            guide.current?.close();
            navigate("tasks");
          }}>前往评测任务</button>
        </div>
      </dialog>
      <dialog ref={dialog} onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
        if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) dialog.current?.close();
      }} className="console-search-dialog" aria-label="搜索评测工作台" onClose={() => searchInvoker.current?.focus()}>
        <div className="console-search-field">
          <ConsoleIcon name="search" size={20} />
          <input ref={search} role="combobox" aria-label="搜索页面、基准、实验和测试集" autoComplete="off"
            aria-autocomplete="list" aria-expanded={results.length > 0} aria-controls={listId}
            aria-activedescendant={activeResult ? listId + "-" + activeIndex : undefined}
            value={query} onChange={(event) => { setQuery(event.currentTarget.value); setActiveResultId(undefined); }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || !results.length) return;
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                const step = event.key === "ArrowDown" ? 1 : -1;
                const index = activeIndex < 0 ? (step > 0 ? 0 : results.length - 1)
                  : (activeIndex + step + results.length) % results.length;
                setActiveResultId(results[index].id);
              } else if (event.key === "Enter" && activeResult) {
                event.preventDefault();
                selectResult(activeResult);
              }
            }} placeholder="搜索页面、基准、实验和测试集" />
          <button type="button" className="console-icon-button" aria-label="关闭搜索" onClick={() => dialog.current?.close()}><ConsoleIcon name="close" size={18} /></button>
        </div>
        <ul className="console-search-results" id={listId} role="listbox" aria-label="搜索结果" hidden={!results.length}>
          {results.map((item, index) => (
            <li key={item.id} role="option" id={listId + "-" + index} aria-selected={activeIndex === index}
              ref={activeIndex === index ? activeOption : undefined}
              onMouseDown={(event) => event.preventDefault()} onClick={() => selectResult(item)}>
              <span className="console-search-result-icon"><ConsoleIcon name={item.icon} size={17} /></span>
              <span className="console-search-result-text"><strong>{item.label}</strong>{item.detail && <small>{item.detail}</small>}</span>
              <span className="console-search-kind">{item.kind}</span>
              <ConsoleIcon name="arrow" size={15} />
            </li>
          ))}
        </ul>
        {!results.length && <p className="console-empty" role="status">
          没有找到匹配的项目。
          {query && <button type="button" className="console-link" onClick={() => {
            setQuery("");
            setActiveResultId(undefined);
            search.current?.focus();
          }}>清空搜索</button>}
        </p>}
        {results.length > 0 && <div className="console-search-keys" aria-hidden="true">
          <span><kbd>↑</kbd> <kbd>↓</kbd> 选择</span><span><kbd>Enter</kbd> 打开</span><span><kbd>Esc</kbd> 关闭</span>
        </div>}
      </dialog>
    </div>
  );
}
