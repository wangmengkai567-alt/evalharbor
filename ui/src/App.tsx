import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { listWorkspaceData, type WorkspaceData } from "./api/experiments";
import { Deck } from "./components/Deck";
import { ConsoleShell } from "./components/ConsoleShell";
import { Dashboard } from "./components/Dashboard";
import { benchmarksFromExperiments } from "./data/benchmarks";
import { useBenchmarkRuns } from "./hooks/useBenchmarkRuns";
import { useReducedMotion } from "./hooks/useReducedMotion";
import { isResultPage, isWorkspacePage, readRoute, type ConsolePage, type Navigate } from "./navigation";
import { experimentRunCount } from "./utils/eval";

interface RouteState {
  page: ConsolePage;
  targetId: string | null;
}

/** the subset of ViewTransition we rely on */
interface ViewTransitionLike {
  ready: Promise<void>;
  updateCallbackDone: Promise<void>;
  finished: Promise<void>;
  skipTransition: () => void;
}

type TransitionableElement = HTMLElement & {
  startViewTransition?: (callback: () => void) => ViewTransitionLike;
};

/** element-scoped view transitions only — document level would freeze the shell */
function supportsElementTransition() {
  return (
    typeof Element !== "undefined" &&
    typeof (Element.prototype as TransitionableElement).startViewTransition === "function"
  );
}

export default function App() {
  const [route, setRoute] = useState<RouteState>(readRoute);
  const [data, setData] = useState<WorkspaceData | null>(null);
  const [error, setError] = useState("");
  const [refreshAttempt, setRefreshAttempt] = useState(0);
  const [benchmarkIntent, setBenchmarkIntent] = useState<{ id: string } | null>(null);
  const refreshExperiments = useCallback(() => setRefreshAttempt((value) => value + 1), []);
  const runState = useBenchmarkRuns();
  const availableExperiments = useMemo(
    () => (data?.experiments ?? []).filter((exp) => experimentRunCount(exp) > 0),
    [data],
  );
  const benchmarkExperiments = useMemo(
    () => availableExperiments.filter((exp) => exp.metadata?.dataset_source !== "generated"),
    [availableExperiments],
  );
  const benchmarks = useMemo(() => benchmarksFromExperiments(benchmarkExperiments), [benchmarkExperiments]);

  /* ── page transition: element-scoped view transition, with a plain fallback ── */
  const contentRef = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const [vtSupported, setVtSupported] = useState(supportsElementTransition);
  const useViewTransition = vtSupported && !reduced;
  /** every navigation gets a number; only the newest one may commit a route */
  const navSeq = useRef(0);
  const activeTransition = useRef<ViewTransitionLike | null>(null);

  const transitionTo = useCallback(
    (next: RouteState) => {
      const seq = ++navSeq.current;

      // a newer navigation supersedes whatever is still playing
      const previous = activeTransition.current;
      activeTransition.current = null;
      if (previous) {
        try {
          previous.skipTransition();
        } catch {
          /* the transition may already be finished */
        }
      }

      const el = contentRef.current as TransitionableElement | null;
      if (!useViewTransition || !el || typeof el.startViewTransition !== "function") {
        setRoute(next);
        return;
      }

      let transition: ViewTransitionLike;
      try {
        transition = el.startViewTransition(() => {
          // the callback can be deferred — drop it if a newer intent exists
          if (seq !== navSeq.current) return;
          flushSync(() => setRoute(next));
          // reset before the new state is captured, otherwise the snapshot keeps the old offset
          if (contentRef.current) contentRef.current.scrollTop = 0;
        });
      } catch {
        // never let an animation failure block navigation
        setVtSupported(false);
        setRoute(next);
        return;
      }

      activeTransition.current = transition;
      transition.ready.catch(() => {});
      transition.updateCallbackDone.catch(() => {});
      transition.finished
        .catch(() => {})
        .finally(() => {
          if (activeTransition.current === transition) activeTransition.current = null;
        });
    },
    [useViewTransition],
  );

  const navigate = useCallback<Navigate>((page, id) => {
    const url = new URL(window.location.href);
    const current = readRoute();
    const targetId = id ?? (isResultPage(page) && isResultPage(current.page) ? current.targetId : null);
    url.searchParams.delete("workspace");
    url.searchParams.delete("experimentId");
    url.searchParams.delete("datasetId");
    if (page === "home") url.searchParams.delete("view");
    else url.searchParams.set("view", page);
    if (isResultPage(page) && targetId) url.searchParams.set("experimentId", targetId);
    if (page === "datasets" && targetId) url.searchParams.set("datasetId", targetId);
    if (url.href !== window.location.href) {
      window.history.pushState(window.history.state, "", url);
      transitionTo({ page, targetId });
    }
  }, [transitionTo]);

  useEffect(() => {
    const restore = () => transitionTo(readRoute());
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, [transitionTo]);

  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;

    async function load() {
      try {
        const results = await listWorkspaceData(controller.signal);
        if (!controller.signal.aborted) {
          setData(results);
          setError("");
        }
      } catch (reason) {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : String(reason));
      } finally {
        if (!controller.signal.aborted) timer = window.setTimeout(load, 5000);
      }
    }

    void load();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [refreshAttempt]);

  const workspacePage = isWorkspacePage(route.page) ? route.page : null;

  return (
    <ConsoleShell page={route.page} navigate={navigate} contentRef={contentRef} pageEnter={!useViewTransition}
      benchmarks={benchmarks}
      experiments={availableExperiments} datasets={data?.datasets ?? []}
      onOpenBenchmark={(id) => { navigate("tasks"); setBenchmarkIntent({ id }); }}>
      {error && <div className="console-alert" role="alert">
        无法加载实验与测试集。{error}
        <button type="button" className="console-link" onClick={refreshExperiments}>重试</button>
      </div>}
      {route.page === "home" && <Dashboard data={data} experiments={availableExperiments} benchmarks={benchmarks}
        runnableCount={runState.options ? Object.keys(runState.options).length : null} navigate={navigate} />}
      <div className="console-workspace" hidden={!workspacePage}>
        <Deck page={workspacePage} navigate={navigate} requestedId={route.targetId} benchmarkIntent={benchmarkIntent}
          experiments={data?.experiments ?? []} datasets={data?.datasets ?? []} availableExperiments={availableExperiments} benchmarkExperiments={benchmarkExperiments}
          benchmarks={benchmarks} runState={runState} loading={!data && !error} loadFailed={Boolean(error)} onRefreshExperiments={refreshExperiments} />
      </div>
    </ConsoleShell>
  );
}
