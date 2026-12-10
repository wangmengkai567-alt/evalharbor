import { useCallback, useEffect, useMemo, useState } from "react";
import { listWorkspaceData, type WorkspaceData } from "./api/experiments";
import { Deck } from "./components/Deck";
import { ConsoleShell } from "./components/ConsoleShell";
import { Dashboard } from "./components/Dashboard";
import { benchmarksFromExperiments } from "./data/benchmarks";
import { useBenchmarkRuns } from "./hooks/useBenchmarkRuns";
import { isResultPage, isWorkspacePage, readRoute, type Navigate } from "./navigation";
import { experimentRunCount } from "./utils/eval";

export default function App() {
  const [route, setRoute] = useState(readRoute);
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
      setRoute({ page, targetId });
    }
  }, []);

  useEffect(() => {
    const restore = () => setRoute(readRoute());
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);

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
    <ConsoleShell page={route.page} navigate={navigate} benchmarks={benchmarks}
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
          benchmarks={benchmarks} runState={runState} loading={!data && !error} onRefreshExperiments={refreshExperiments} />
      </div>
    </ConsoleShell>
  );
}
