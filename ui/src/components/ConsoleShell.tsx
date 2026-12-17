import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { DatasetSummary } from "../api/experiments";
import type { ExperimentSummary } from "../api/types";
import { benchKey, benchmarkDisplayName, type Benchmark } from "../data/benchmarks";
import { useReducedMotion } from "../hooks/useReducedMotion";
import { useSpring } from "../hooks/useSpring";
import { PAGE_LABELS, type ConsolePage, type Navigate } from "../navigation";
import { AuroraBackground } from "./motion/AuroraBackground";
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
  const nav = useRef<HTMLElement>(null);
  const glider = useRef<HTMLSpanElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const guide = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const reduced = useReducedMotion();
  const term = query.trim().toLocaleLowerCase();
  const hour = new Date().getHours();
  const greeting = hour < 6 || hour >= 18 ? "晚上好" : hour < 12 ? "上午好" : "下午好";

  const activeIndex = NAVIGATION.findIndex((item) => item.page === page);

  /* ── shared liquid-glass glider ─────────────────────────────── */
  const paintGlider = useCallback((value: number, velocity: number) => {
    const el = glider.current;
    if (!el) return;
    const stretch = reduced ? 0 : Math.min(Math.abs(velocity) * 0.00034, 0.2);
    el.style.transform = `translate3d(0, ${value.toFixed(2)}px, 0) scaleY(${(1 + stretch).toFixed(4)}) scaleX(${(1 - stretch * 0.3).toFixed(4)})`;
    el.style.setProperty("--glider-sheen", `${(18 + stretch * 190).toFixed(0)}%`);
  }, [reduced]);

  const moveGlider = useSpring(paintGlider);
  const positioned = useRef(false);

  /* measure the real slot instead of trusting a hard-coded row height */
  const measureSlot = useCallback((index: number) => {
    const host = nav.current;
    if (!host || index < 0) return null;
    const target = host.querySelectorAll("button")[index];
    if (!target) return null;
    return { y: target.offsetTop, h: target.offsetHeight };
  }, []);

  useLayoutEffect(() => {
    const slot = measureSlot(activeIndex);
    if (!slot) return;
    if (glider.current) glider.current.style.height = `${slot.h}px`;
    // the click handler already sent the glider on its way; this only covers
    // route changes that did not come from a nav click (deep link, popstate)
    moveGlider(slot.y, !positioned.current);
    positioned.current = true;
  }, [activeIndex, measureSlot, moveGlider]);

  /** the glider answers the click immediately; the page swap follows behind it */
  const handleNav = useCallback((index: number, target: ConsolePage) => {
    const slot = measureSlot(index);
    if (slot) moveGlider(slot.y, false);
    navigate(target);
  }, [measureSlot, moveGlider, navigate]);

  useEffect(() => {
    const onResize = () => {
      const slot = measureSlot(activeIndex);
      if (!slot) return;
      if (glider.current) glider.current.style.height = `${slot.h}px`;
      moveGlider(slot.y, true);
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [activeIndex, measureSlot, moveGlider]);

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

  const matches = (label: string) => label.toLocaleLowerCase().includes(term);
  const results = [
    ...benchmarks.filter((item) => matches(`${benchmarkDisplayName(item)} ${benchKey(item)} ${item.name}`)).slice(0, 5).map((item) => ({
      id: `benchmark-${benchKey(item)}`,
      icon: "tasks" as const,
      label: benchmarkDisplayName(item),
      detail: "基准测试",
      open: () => onOpenBenchmark(benchKey(item)),
    })),
    ...experiments.filter((item) => matches(`${item.dataset_name} ${item.name ?? ""} ${runLabel(item)}`)).slice(0, 4).map((item) => ({
      id: `experiment-${item.id}`,
      icon: "experiments" as const,
      label: item.name || item.dataset_name,
      detail: runLabel(item),
      open: () => navigate("evaluation", item.id),
    })),
    ...datasets.filter((item) => item.metadata?.source === "generated" && matches(item.name ?? "")).slice(0, 3).map((item) => ({
      id: `dataset-${item.id}`,
      icon: "datasets" as const,
      label: item.name ?? item.id,
      detail: "生成测试集",
      open: () => navigate("datasets", item.id),
    })),
  ];

  return (
    <div className="console-shell">
      <AuroraBackground />
      <aside className="console-sidebar">
        <button type="button" className="console-brand" onClick={() => navigate("home")} aria-label="EvalHarbor 首页">
          <span className="console-brand-mark" aria-hidden="true" />
          <strong>EvalHarbor</strong>
        </button>
        <nav ref={nav} className="console-nav" aria-label="主导航">
          <span ref={glider} className="nav-glider" aria-hidden="true" />
          {NAVIGATION.map(({ page: target, icon }, index) => (
            <button key={target} type="button" aria-current={page === target ? "page" : undefined} onClick={() => handleNav(index, target)}>
              <ConsoleIcon name={icon} />
              {PAGE_LABELS[target]}
            </button>
          ))}
        </nav>
        <button type="button" className="console-quick-eval" onClick={() => navigate("tasks")}>
          <strong>快速评测<br />你的智能体能力</strong><ConsoleIcon name="arrow" />
        </button>
      </aside>
      <div className={`console-main console-main--${page}`}>
        <header className="console-header">
          {page === "home" && <div className="console-greeting"><small>{greeting}，</small><strong>欢迎使用 EvalHarbor</strong></div>}
          <button type="button" className="console-search-trigger" onClick={openSearch} aria-label="搜索基准、实验和测试集">
            <ConsoleIcon name="search" size={18} />
            <span>搜索基准、实验和测试集</span>
            <kbd>Ctrl K</kbd>
          </button>
          <button type="button" className="console-header-action" aria-label="查看实验动态" title="实验动态" onClick={() => navigate("experiments")}><ConsoleIcon name="activity" /></button>
          <button type="button" className="console-header-action" aria-label="查看使用指南" title="使用指南" onClick={() => guide.current?.showModal()}><ConsoleIcon name="help" /></button>
        </header>
        <div ref={contentRef} className="console-content">{children}</div>
      </div>
      <dialog ref={guide} className="console-search-dialog console-guide glass glass--2" aria-labelledby="console-guide-title">
        <h2 id="console-guide-title">开始第一次评测</h2>
        <ol><li>进入「评测任务」，选一项可运行的基准。</li><li>点击「运行测试」，选择框架、被测模型和样本数，再开始实验。</li><li>在「实验管理」打开这场实验，查看结果和执行轨迹。</li></ol>
        <button type="button" className="console-secondary" onClick={() => guide.current?.close()}>关闭</button>
      </dialog>
      <dialog ref={dialog} className="console-search-dialog glass glass--2" aria-label="搜索评测工作台">
        <div className="console-search-field">
          <ConsoleIcon name="search" size={20} />
          <input ref={search} aria-label="搜索基准、实验和测试集" value={query} onChange={(event) => setQuery(event.currentTarget.value)} placeholder="搜索基准、实验和测试集" />
          <button type="button" className="console-icon-button" aria-label="关闭搜索" onClick={() => dialog.current?.close()}><ConsoleIcon name="close" size={18} /></button>
        </div>
        <ul className="console-search-results">
          {results.map((item) => (
            <li key={item.id}>
              <button type="button" onClick={() => { dialog.current?.close(); item.open(); }}>
                <ConsoleIcon name={item.icon} size={18} />
                <span><strong>{item.label}</strong><small>{item.detail}</small></span>
                <ConsoleIcon name="arrow" size={16} />
              </button>
            </li>
          ))}
        </ul>
        {!results.length && <p className="console-empty">没有找到匹配的项目。</p>}
      </dialog>
    </div>
  );
}
