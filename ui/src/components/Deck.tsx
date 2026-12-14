import { useCallback, useEffect, useMemo, useState } from "react";
import { isBenchmarkRunActive, isBenchmarkRunComplete, type BenchmarkRun } from "../api/benchmarkRuns";
import { datasetVersionLabel } from "../api/generatedDatasets";
import { getExperimentContext, getExperimentJson, type DatasetSummary } from "../api/experiments";
import type { AgentInfo, ExperimentContext, ExperimentRecord, ExperimentSummary } from "../api/types";
import { benchExperiments, benchmarkDisplayName, benchKey, normKey, type Benchmark } from "../data/benchmarks";
import type { useBenchmarkRuns } from "../hooks/useBenchmarkRuns";
import { useDeck } from "../hooks/useDeck";
import { isResultPage, type Navigate, type RunQuery, type WorkspacePage } from "../navigation";
import { coverage, defaultSelection, experimentRunCount } from "../utils/eval";
import { describeRun, matchesTarget, runTarget, visibleRuns, type RunRow } from "../utils/runs";
import { applyModelPricing } from "../utils/pricing";
import {
  agentDisplayName,
  dbAgentFromExperiment,
  dbTestedAgentModelNamesForSelection,
} from "../utils/dbIdentity";
import { BenchmarkRunDialog } from "./BenchmarkRunDialog";
import { BenchmarkRunList } from "./BenchmarkRunList";
import { BenchmarkCatalog } from "./BenchmarkCatalog";
import { ConsoleIcon } from "./ConsoleIcon";
import { ExperimentHistory } from "./ExperimentHistory";
import { DatasetWorkshop } from "./DatasetWorkshop";
import { EvalPanel } from "./EvalPanel";
import { RunControls, TraceControls } from "./TraceControls";
import { TracePanel } from "./TracePanel";

interface Props {
  page: WorkspacePage | null;
  navigate: Navigate;
  requestedId: string | null;
  runQuery: RunQuery;
  benchmarkIntent: { id: string } | null;
  experiments: ExperimentSummary[];
  datasets: DatasetSummary[];
  availableExperiments: ExperimentSummary[];
  benchmarkExperiments: ExperimentSummary[];
  benchmarks: Benchmark[];
  runState: ReturnType<typeof useBenchmarkRuns>;
  loading: boolean;
  loadFailed: boolean;
  onRefreshExperiments: () => void;
}

export function Deck({
  page, navigate, requestedId, runQuery, benchmarkIntent, experiments, datasets, availableExperiments,
  benchmarkExperiments, benchmarks, runState, loading, loadFailed, onRefreshExperiments,
}: Props) {
  useDeck(page, navigate);
  const generatedExperiments = availableExperiments.filter((exp) => exp.metadata?.dataset_source === "generated");
  const resultPage = isResultPage(page);
  const [lastExperimentId, setLastExperimentId] = useState<string | null>(null);
  const selectedId = (resultPage && requestedId) || lastExperimentId
    || defaultSelection(availableExperiments, benchmarks)?.exp.id || availableExperiments[0]?.id || experiments.find((exp) => !exp.versionError)?.id;
  const [result, setResult] = useState<{
    experimentId: string;
    revision: string;
    records: ExperimentRecord[];
    context: ExperimentContext;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [toast, setToast] = useState("");
  const { options, optionsError, adapters, adaptersError, runs, runsError, track } = runState;
  const runnableBenchmarks = useMemo(() => options && new Set(Object.keys(options)), [options]);
  const [runDialog, setRunDialog] = useState<{ dataset: string; jobId?: string; generatedName?: string } | null>(null);
  const [autoOpenJobId, setAutoOpenJobId] = useState<string | null>(null);
  const [requestedResult, setRequestedResult] = useState<{ id: string; panel: 1 | 2 } | null>(null);
  const runBenchmark = benchmarks.find((benchmark) => benchKey(benchmark) === runDialog?.dataset);
  const selectedJob = runs.find(({ id }) => id === runDialog?.jobId);
  const generatedDialog = runDialog?.generatedName !== undefined;
  const generatedAgentName = (id: string) => adapters?.find((adapter) => adapter.id === id)?.label ?? id;
  function benchmarkName(id: string): string {
    const benchmark = benchmarks.find((entry) => benchKey(entry) === id);
    return benchmark ? benchmarkDisplayName(benchmark) : id;
  }

  const targetExp = experiments.find((exp) => exp.id === selectedId);
  const selectedExp = targetExp && !targetExp.versionError ? targetExp : null;
  const selectedBench = benchmarks.find((b) => selectedId && b.experimentIds?.includes(selectedId)) ?? null;
  const selectedAgent = selectedExp ? dbAgentFromExperiment(selectedExp) : null;
  const selectedVersion = selectedExp?.dataset_version_id;
  const revision = selectedExp?.result_summary.revision;
  const running = runs.some((run) => run.experiment_id === selectedId && isBenchmarkRunActive(run));
  const selectedDatasetName = selectedBench ? benchmarkDisplayName(selectedBench) : selectedExp?.dataset_name;
  const selectedRunCount = selectedExp ? experimentRunCount(selectedExp) : 0;
  const activeResult = result && result.experimentId === selectedId && result.revision === revision ? result : null;
  const context = activeResult?.context ?? null;
  const testedAgentModels = dbTestedAgentModelNamesForSelection(selectedExp, context, activeResult?.records ?? []);
  const testedAgentModel = testedAgentModels[0];
  const records = useMemo(
    () => applyModelPricing(activeResult?.records ?? [], testedAgentModel),
    [activeResult, testedAgentModel],
  );

  const { target, order, filter, threshold } = runQuery;
  const rows = useMemo(() => records.map(describeRun), [records]);
  const visible = useMemo(() => visibleRuns(rows, filter, order, threshold), [rows, filter, order, threshold]);
  const requested = target ? rows.find(({ record }) => matchesTarget(record, target)) : undefined;
  const selected = requested && visible.includes(requested) ? requested : null;
  const targetState = !target || selected ? null : requested ? "hidden" : "missing";

  const selectRun = useCallback((row: RunRow, replace = false) => {
    navigate("trace", row.record.experiment_id, { target: runTarget(row.record), replace });
  }, [navigate]);

  function viewTrace(row: RunRow) {
    // Restore the same row when the user returns to the analysis entry.
    navigate("evaluation", row.record.experiment_id, { target: runTarget(row.record), replace: true });
    selectRun(row);
  }

  useEffect(() => {
    if (!resultPage || !selectedExp) return;
    if (page === "trace" && !target && visible.length) selectRun(visible[0], true);
    else if (!requestedId) navigate(page, selectedExp.id, { replace: true });
  }, [page, resultPage, requestedId, selectedExp, target, visible, selectRun, navigate]);

  const matchingExperiments = useMemo(() => {
    const matches = selectedBench ? benchExperiments(selectedBench, availableExperiments)
      : availableExperiments.filter((exp) => exp.dataset_id === selectedExp?.dataset_id);
    return selectedExp && !matches.includes(selectedExp) ? [selectedExp, ...matches] : matches;
  }, [availableExperiments, selectedBench, selectedExp]);

  const agentOptions = useMemo(() => {
    const unique = new Map<string, { exp: ExperimentSummary; agent: AgentInfo }>();
    for (const exp of matchingExperiments) {
      const agent = dbAgentFromExperiment(exp);
      if (agent && !unique.has(agent.id)) unique.set(agent.id, { exp, agent });
    }
    return [...unique.values()];
  }, [matchingExperiments]);

  const runOptions = matchingExperiments.filter(
    (experiment) => dbAgentFromExperiment(experiment)?.id === selectedAgent?.id,
  );

  const viewResult = useCallback((id: string, panel: 1 | 2) => {
    setRequestedResult({ id, panel });
    onRefreshExperiments();
  }, [onRefreshExperiments]);

  function onNewRun(run: BenchmarkRun) {
    track(run);
    setRunDialog({ dataset: run.dataset, jobId: run.id, generatedName: runDialog?.generatedName });
    setAutoOpenJobId(run.id);
  }

  useEffect(() => {
    if (resultPage && requestedId) setLastExperimentId(requestedId);
  }, [resultPage, requestedId]);

  useEffect(() => {
    if (benchmarkIntent) setRunDialog({ dataset: benchmarkIntent.id });
  }, [benchmarkIntent]);

  useEffect(() => {
    const run = runs.find(({ id }) => id === autoOpenJobId);
    if (!run || isBenchmarkRunActive(run)) return;
    setAutoOpenJobId(null);
    if (!run.experiment_id) return;
    if (isBenchmarkRunComplete(run) && page && runDialog?.jobId === run.id) {
      viewResult(run.experiment_id, 2);
    } else {
      onRefreshExperiments();
    }
  }, [autoOpenJobId, runs, page, runDialog?.jobId, viewResult, onRefreshExperiments]);

  useEffect(() => {
    if (!requestedResult) return;
    const result = experiments.find((experiment) => experiment.id === requestedResult.id);
    if (!result) return;
    if (result.versionError) {
      setRequestedResult(null);
      return;
    }
    navigate(requestedResult.panel === 1 ? "trace" : "evaluation", requestedResult.id);
    setRunDialog(null);
    setRequestedResult(null);
  }, [experiments, requestedResult, navigate]);

  useEffect(() => {
    setToast("");
  }, [selectedId]);

  useEffect(() => {
    if (!resultPage || !selectedExp || selectedRunCount === 0) {
      setToast("");
      return;
    }
    const controller = new AbortController();

    // Polling replaces experiment objects even when the saved results are unchanged.
    async function loadResults(exp: ExperimentSummary) {
      const experimentId = exp.id;
      setToast("");
      try {
        const records = await getExperimentJson(experimentId, controller.signal);
        if (controller.signal.aborted) return;
        const context = await getExperimentContext(exp, records);
        if (!controller.signal.aborted) setResult({ experimentId, revision: exp.result_summary.revision, records, context });
      } catch (e) {
        if (!controller.signal.aborted) setToast(`加载实验结果失败。${e instanceof Error ? e.message : String(e)}`);
      }
    }

    void loadResults(selectedExp);
    return () => controller.abort();
  }, [resultPage, selectedId, selectedRunCount, revision, attempt]);

  useEffect(() => {
    if (page !== "trace" || !visible.length) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || document.querySelector("dialog[open]")) return;
      if (e.target instanceof HTMLElement && e.target.closest("button, select, input, textarea, [contenteditable]")) return;
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      const index = selected ? visible.indexOf(selected) : e.key === "ArrowDown" ? -1 : visible.length;
      const next = visible[index + (e.key === "ArrowDown" ? 1 : -1)];
      if (next) selectRun(next);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [page, visible, selected, selectRun]);

  const jobDatasetName = (id: string) => datasets.find((dataset) => dataset.id === id)?.name ?? benchmarkName(id);

  function openJob(run: BenchmarkRun) {
    const generatedName = run.version_id
      ? jobDatasetName(run.dataset)
      : undefined;
    setRunDialog({ dataset: run.dataset, jobId: run.id, generatedName });
  }

  return (
    <main className={resultPage ? "workspace workspace--result" : "workspace"}>
      {page === "tasks" && (
        <BenchmarkCatalog benchmarks={benchmarks} experiments={benchmarkExperiments}
          selectedKey={selectedBench ? normKey(benchKey(selectedBench)) : null}
          runnable={runnableBenchmarks} optionsError={optionsError}
          onOpen={(dataset) => setRunDialog({ dataset })} onView={(id) => navigate("evaluation", id)} />
      )}

      {page === "experiments" && (
        <div className="console-page">
          <div className="console-page-heading">
            <div><h1>实验管理</h1><p>查看运行进度、执行轨迹和历史结果。</p></div>
            <button type="button" className="console-primary" onClick={() => navigate("tasks")}><ConsoleIcon name="plus" size={18} />新建评测任务</button>
          </div>
          <BenchmarkRunList runs={runs} datasetName={jobDatasetName}
            error={runsError} onOpen={openJob} />
          <ExperimentHistory runs={runs} experiments={experiments} benchmarks={benchmarks} loading={loading} navigate={navigate} />
        </div>
      )}

      {resultPage && (
        <>
          <div className="workspace-result-header">
            <div className="console-page-heading">
              <h1>{page === "trace" ? "执行轨迹" : "评估分析"}</h1>
              <div className="catalog-actions">
                <button type="button" className="console-secondary" onClick={() => navigate("experiments")}>实验管理</button>
                {selectedExp && <button type="button" className="console-link" onClick={() => navigate(page === "trace" ? "evaluation" : "trace", selectedExp.id)}>
                  {page === "trace" ? "查看结果" : "查看轨迹"} <ConsoleIcon name="arrow" size={16} />
                </button>}
              </div>
            </div>
            {selectedExp && <TraceControls
              benchmarkName={selectedVersion ? `${selectedDatasetName} · 实际运行${datasetVersionLabel(selectedVersion)}` : selectedDatasetName ?? selectedExp.dataset_name}
              runOptions={runOptions}
              agentOptions={agentOptions}
              selectedAgent={selectedAgent}
              selectedExperimentId={selectedExp.id}
              onRunChange={(id) => navigate(page, id)}
            />}
            {selectedExp && !toast && (activeResult || (!selectedRunCount && target)) && (
              <RunControls query={runQuery} count={visible.length} total={rows.length}
                targetState={targetState} onChange={(changes) => navigate(page, selectedExp.id, changes)} />
            )}
          </div>
          {toast && <p className="console-alert" role="alert">
            {toast} <button className="console-link" onClick={() => setAttempt((n) => n + 1)}>重试</button>
          </p>}
          {targetExp?.versionError && <p className="console-alert" role="alert">{targetExp.versionError}</p>}
          {!targetExp && !loadFailed && <p className="console-empty">{loading ? "正在加载实验…" : requestedId ? "找不到这场实验。" : "暂无实验结果，可先运行一项评测。"}</p>}
          {selectedExp && running && <p className="dashboard-note" role="status">
            实验运行中 · 运行记录覆盖率 {coverage(selectedExp.result_summary.recorded, selectedExp.result_summary.planned)}
          </p>}
          {selectedExp && runsError && <p className="console-alert" role="alert">无法确认运行状态。{runsError}</p>}
          {selectedExp && !running && !selectedRunCount && !loadFailed && !runsError && (
            <p className="console-empty">该实验尚无运行记录。</p>
          )}
          {selectedExp && !toast && selectedRunCount > 0 && !activeResult && (
            <p className="console-empty">正在加载实验结果…</p>
          )}
          {selectedExp && !toast && activeResult && page === "trace" && (
            <TracePanel key={selectedExp.id} rows={visible} selected={selected} onSelect={selectRun} />
          )}
          {selectedExp && !toast && page === "evaluation" && (activeResult || !selectedRunCount) && (
            <EvalPanel
              details={{ rows: visible, selected, filtered: filter !== "all" || order !== "original", onView: viewTrace }}
              metadata={selectedExp.metadata}
              summary={selectedExp.result_summary} repetitions={selectedExp.repetitions}
              benchmark={selectedBench} records={records} context={context} agent={selectedAgent}
              experimentDatasetName={selectedExp.dataset_name} datasetVersionId={selectedVersion}
              projectName={selectedExp.project_name} testedAgentModel={testedAgentModels.join("、")}
            />
          )}
        </>
      )}

      <section className="workspace-view" aria-labelledby="dataset-page-title" hidden={page !== "datasets"}>
        <div className="workspace-result-header console-page-heading">
          <h1 id="dataset-page-title">测试集管理</h1>
        </div>
        <DatasetWorkshop
          active={page === "datasets"}
          requestedDatasetId={page === "datasets" ? requestedId : null}
          experiments={generatedExperiments}
          runs={runs.filter((run) => Boolean(run.version_id))}
          runsError={runsError}
          agentName={generatedAgentName}
          onRun={(dataset, name, jobId) => setRunDialog({ dataset, generatedName: name, jobId })}
          onExperimentSelect={(id) => navigate("evaluation", id)}
        />
      </section>

      {page && runDialog ? (
        <BenchmarkRunDialog
          key={runDialog.dataset}
          dataset={runDialog.dataset}
          name={runDialog.generatedName ?? benchmarkName(runDialog.dataset)}
          generated={generatedDialog}
          agents={generatedDialog ? adapters : options && (options[runDialog.dataset] ?? []).map((id) => ({ id, label: `${agentDisplayName(id)}（${id}）` }))}
          agentsError={generatedDialog ? adaptersError : optionsError}
          experiments={generatedDialog
            ? generatedExperiments.filter((experiment) => experiment.dataset_id === runDialog.dataset)
            : runBenchmark ? benchExperiments(runBenchmark, benchmarkExperiments) : []}
          run={selectedJob}
          versionError={experiments.find((exp) => exp.id === selectedJob?.experiment_id)?.versionError}
          onClose={() => setRunDialog(null)}
          onSubmitted={onNewRun}
          onViewResult={viewResult}
        />
      ) : null}

    </main>
  );
}
