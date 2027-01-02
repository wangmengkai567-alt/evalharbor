import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { listWorkspaceData, type WorkspaceData } from "./api/experiments";
import { datasetVersionLabel } from "./api/generatedDatasets";
import { Deck } from "./components/Deck";
import { ConsoleShell } from "./components/ConsoleShell";
import { Dashboard } from "./components/Dashboard";
import { benchmarksFromExperiments } from "./data/benchmarks";
import { useBenchmarkRuns } from "./hooks/useBenchmarkRuns";
import { useReducedMotion } from "./hooks/useReducedMotion";
import { isWorkspacePage, readRoute, routeUrl, type RouteState, type Navigate } from "./navigation";
import { experimentRunCount } from "./utils/eval";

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
  const [route, setRoute] = useState<RouteState>(() => readRoute());
  const [data, setData] = useState<WorkspaceData | null>(null);
  const [error, setError] = useState("");
  const [refreshAttempt, setRefreshAttempt] = useState(0);
  const [benchmarkIntent, setBenchmarkIntent] = useState<{ id: string } | null>(null);
  const refreshExperiments = useCallback(() => setRefreshAttempt((value) => value + 1), []);
  const runState = useBenchmarkRuns();
  const experiments = useMemo(() => {
    const jobs = new Map(runState.runs.filter((run) => run.version_id && run.experiment_id)
      .map((run) => [run.experiment_id, run]));
    return (data?.experiments ?? []).map((entry) => {
      const job = jobs.get(entry.id);
      const requested = entry.metadata?.requested_dataset_version_id;
      const submittedVersionId = job?.version_id ?? (typeof requested === "string" ? requested : undefined);
      const exp = { ...entry, submittedVersionId };
      const actual = exp.dataset_version_id;
      if (job && job.dataset !== exp.dataset_id) {
        return { ...exp, versionError: "实验与提交的测试集不一致。" };
      }
      if (requested != null && (typeof requested !== "string" || !requested)) {
        return { ...exp, versionError: "提交版本标识无效。" };
      }
      if (job?.snapshot?.actual_version_id && job.snapshot.actual_version_id !== actual) {
        return { ...exp, versionError: "任务记录与实验实际版本不一致。" };
      }
      const mismatch = [job?.version_id, requested].find(
        (id): id is string => typeof id === "string" && id !== actual,
      );
      if (mismatch) {
        return { ...exp, versionError: `提交${datasetVersionLabel(mismatch)} 与实际运行版本不符。` };
      }
      if (!actual && exp.metadata?.dataset_source === "generated") {
        return { ...exp, versionError: "自建实验缺少实际运行版本。" };
      }
      return exp;
    });
  }, [data, runState.runs]);
  const availableExperiments = useMemo(
    () => experiments.filter((exp) => !exp.versionError && experimentRunCount(exp) > 0),
    [experiments],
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
      if (next.page === route.page || !useViewTransition || !el || typeof el.startViewTransition !== "function") {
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
    [route.page, useViewTransition],
  );

  const navigate = useCallback<Navigate>((page, id, changes) => {
    // A late scroll from the outgoing page must not overwrite a newer navigation.
    if (changes?.replace) {
      const current = readRoute();
      if (current.page !== page || (current.targetId && current.targetId !== id)) return;
    }
    const url = routeUrl(page, id, changes);
    if (url.href === window.location.href) return;
    if (changes?.replace) window.history.replaceState(window.history.state, "", url);
    else window.history.pushState(window.history.state, "", url);
    transitionTo(readRoute(url));
  }, [transitionTo]);

  useEffect(() => {
    const restore = () => transitionTo(readRoute());
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, [transitionTo]);

  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    let etag: string | undefined;

    async function load() {
      try {
        const results = await listWorkspaceData(controller.signal, etag);
        if (!controller.signal.aborted) {
          if (results) {
            etag = results.etag;
            setData(results.data);
          }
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
    <ConsoleShell page={route.page} syncState={error ? "error" : data ? "ready" : "loading"} navigate={navigate} contentRef={contentRef} pageEnter={!useViewTransition}
      benchmarks={benchmarks}
      experiments={availableExperiments} datasets={data?.datasets ?? []}
      onOpenBenchmark={(id) => { navigate("tasks"); setBenchmarkIntent({ id }); }}>
      {error && <div className="console-alert" role="alert">
        无法加载实验与测试集。{error}
        <button type="button" className="console-link" onClick={refreshExperiments}>重试</button>
      </div>}
      {route.page === "home" && <Dashboard data={data} experiments={availableExperiments} benchmarks={benchmarks}
        runnableOptions={runState.options}
        runs={runState.runs} loading={!data && !error} navigate={navigate} />}
      <div className="console-workspace" hidden={!workspacePage}>
        <Deck comparison={route.comparison} page={workspacePage} navigate={navigate} requestedId={route.targetId} runQuery={route.runs} benchmarkIntent={benchmarkIntent}
          experiments={experiments} datasets={data?.datasets ?? []} availableExperiments={availableExperiments} benchmarkExperiments={benchmarkExperiments}
          benchmarks={benchmarks} runState={runState} loading={!data && !error} loadFailed={Boolean(error)} onRefreshExperiments={refreshExperiments} />
      </div>
    </ConsoleShell>
  );
}
