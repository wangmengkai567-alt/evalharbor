import { useCallback, useEffect, useMemo, useState } from "react";
import { isBenchmarkRunActive, isBenchmarkRunComplete, type BenchmarkRun } from "../api/benchmarkRuns";
import { datasetVersionLabel } from "../api/generatedDatasets";
import type { DatasetSummary } from "../api/experiments";
import type { AgentInfo, ExperimentSummary } from "../api/types";
import { benchExperiments, benchmarkDisplayName, benchKey, catalogId, normKey, type Benchmark } from "../data/benchmarks";
import type { useBenchmarkRuns } from "../hooks/useBenchmarkRuns";
import { useExperimentResult } from "../hooks/useExperimentResult";
import { useRunSelection } from "../hooks/useRunSelection";
import { useDeck } from "../hooks/useDeck";
import { isResultPage, type ComparisonQuery, type Navigate, type RunQuery, type WorkspacePage } from "../navigation";
import { coverage, defaultExperimentId } from "../utils/eval";
import { agentDisplayName, dbAgentFromExperiment } from "../utils/dbIdentity";
import { ExtensionPanel } from "./ExtensionPanel";
import type { AutoEvaluation } from "../api/evaluations";
import { BenchmarkRunDialog } from "./BenchmarkRunDialog";
import { JobManager } from "./JobManager";
import { BenchmarkCatalog } from "./BenchmarkCatalog";
import { ConsoleIcon } from "./ConsoleIcon";
import { ExperimentComparison } from "./ExperimentComparison";
import { ExperimentHistory } from "./ExperimentHistory";
import { DatasetWorkshop } from "./DatasetWorkshop";
import { SystemSettings } from "./SystemSettings";
import { EvalPanel } from "./EvalPanel";
import { RunControls, TraceControls } from "./TraceControls";
import { TracePanel } from "./TracePanel";

interface Props {
  comparison?: ComparisonQuery;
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
  comparison, page, navigate, requestedId, runQuery, benchmarkIntent, experiments, datasets, availableExperiments,
  benchmarkExperiments, benchmarks, runState, loading, loadFailed, onRefreshExperiments,
}: Props) {
  useDeck(page, navigate);
  const [selection, setSelection] = useState<string[]>([]);
  useEffect(() => {
    if (comparison) setSelection(comparison.ids);
  }, [comparison]);
  const generatedExperiments = availableExperiments.filter((exp) => exp.metadata?.dataset_source === "generated");
  const resultPage = isResultPage(page);
  const [lastExperimentId, setLastExperimentId] = useState<string | null>(null);
  const selectedId = (resultPage && requestedId) || lastExperimentId
    || defaultExperimentId(availableExperiments, benchmarks) || availableExperiments[0]?.id || experiments.find((exp) => !exp.versionError)?.id;
  const { capabilities, refreshCapabilities, options, optionsError, adapters, adaptersError, runs, runsError, track } = runState;
  const runnableBenchmarks = useMemo(() => options && new Set(Object.keys(options)), [options]);
  const [runDialog, setRunDialog] = useState<{
    dataset: string; jobId?: string; versionId?: string; generatedName?: string; agentId?: string;
  } | null>(null);
  const [autoOpenJobId, setAutoOpenJobId] = useState<string | null>(null);
  const [requestedResult, setRequestedResult] = useState<{ id: string; panel: 1 | 2 } | null>(null);
  const runBenchmark = benchmarks.find((benchmark) => benchKey(benchmark) === runDialog?.dataset);
  const selectedJob = runs.find(({ id }) => id === runDialog?.jobId);
  const generatedDialog = runDialog?.generatedName !== undefined;
  const generatedAgentName = (id: string) => adapters?.find((adapter) => adapter.id === id)?.label ?? id;
  function benchmarkName(id: string): string {
    const benchmark = benchmarks.find((entry) => benchKey(entry) === catalogId(id));
    return benchmark ? benchmarkDisplayName(benchmark) : id;
  }

  const targetExp = experiments.find((exp) => exp.id === selectedId);
  const selectedExp = targetExp && !targetExp.versionError ? targetExp : null;
  const selectedBench = benchmarks.find((b) => selectedId && b.experimentIds?.includes(selectedId)) ?? null;
  const selectedAgent = selectedExp ? dbAgentFromExperiment(selectedExp) : null;
  const selectedVersion = selectedExp?.dataset_version_id;
  const running = runs.some((run) => run.experiment_id === selectedId && isBenchmarkRunActive(run));
  const selectedDatasetName = selectedBench ? benchmarkDisplayName(selectedBench) : selectedExp?.dataset_name;
  const {
    records, count: selectedRunCount, models: testedAgentModels,
    ready: activeResult, error: toast, retry,
  } = useExperimentResult(resultPage ? selectedExp : null);
  const { target, filter, order } = runQuery;
  const { rows, visible, selected, targetState, selectRun, viewTrace } = useRunSelection(
    page, requestedId, selectedExp?.id, runQuery, records, navigate,
  );

  const clearRunFilter = resultPage && selectedExp && filter !== "all" && rows.length > 0
    ? () => navigate(page, selectedExp.id, { filter: "all" }) : undefined;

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
    setRunDialog({ ...runDialog, dataset: run.version_id ? run.dataset : catalogId(run.dataset), jobId: run.id });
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

  const jobDatasetName = (id: string) => datasets.find((dataset) => dataset.id === id)?.name ?? benchmarkName(id);

  return (
    <main className={resultPage ? "workspace workspace--result" : "workspace"}>
      {page === "settings" && <SystemSettings registry={capabilities} onProfilesChanged={refreshCapabilities} onAdaptersChanged={runState.refreshAdapters} />}
      {page === "tasks" && (
        <BenchmarkCatalog benchmarks={benchmarks} experiments={benchmarkExperiments}
          selectedKey={selectedBench ? normKey(benchKey(selectedBench)) : null}
          runnable={runnableBenchmarks} capabilities={capabilities} optionsError={optionsError}
          onRefresh={refreshCapabilities}
          onOpen={(dataset) => setRunDialog({ dataset })} onView={(id) => navigate("evaluation", id)} />
      )}

      {page === "experiments" && comparison && (
        <ExperimentComparison query={comparison} experiments={experiments} loading={loading} loadFailed={loadFailed} navigate={navigate} />
      )}
      {page === "experiments" && !comparison && (
        <div className="console-page">
          <div className="console-page-heading">
            <div><h1>实验管理</h1><p>查看运行进度、执行轨迹和历史结果。</p></div>
            <button type="button" className="console-primary" onClick={() => navigate("tasks")}><ConsoleIcon name="plus" size={18} />新建评测任务</button>
          </div>
          <JobManager jobId={requestedId} select={(id) => navigate("experiments", id)}
            datasetName={jobDatasetName} onView={viewResult}
            versionError={(id) => experiments.find((exp) => exp.id === id)?.versionError}
            onRefresh={onRefreshExperiments} />
          <ExperimentHistory selection={selection} onSelect={setSelection} runs={runs} experiments={experiments} benchmarks={benchmarks} loading={loading} loadFailed={loadFailed} navigate={navigate} />
        </div>
      )}

      {resultPage && (
        <>
          <div className="workspace-result-header">
            <div className="console-page-heading">
              <h1>{page === "trace" ? "执行轨迹" : "评估分析"}</h1>
              <div className="catalog-actions">
                {page === "evaluation" && selectedExp && !running && selectedRunCount > 0 &&
                  <ExtensionPanel key={selectedExp.id} experimentId={selectedExp.id}
                    automatic={selectedExp.metadata?.extensions as AutoEvaluation | undefined}
                    refresh={onRefreshExperiments} />}
                {comparison && <button type="button" className="console-primary"
                  onClick={() => navigate("experiments", undefined, { comparison })}>返回对比分析</button>}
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
            {toast} <button className="console-link" onClick={retry}>重试</button>
          </p>}
          {targetExp?.versionError && <p className="console-alert" role="alert">{targetExp.versionError}</p>}
          {!targetExp && !loadFailed && <p className="console-empty">{loading ? "正在加载实验…" : requestedId ? "找不到这场实验。" : "暂无实验结果，可先运行一项评测。"}</p>}
          {selectedExp && running && <p className="dashboard-note" role="status">
            实验运行中 · 运行记录覆盖率 {coverage(selectedExp.result_summary.recorded, selectedExp.result_summary.planned)}
          </p>}
          {selectedExp && runsError && <p className="console-alert" role="alert">无法确认运行状态。{runsError}</p>}
          {page === "trace" && selectedExp && !running && !selectedRunCount && !loadFailed && !runsError && (
            <p className="console-empty">该实验尚无运行记录。</p>
          )}
          {selectedExp && !toast && selectedRunCount > 0 && !activeResult && (
            <p className="console-empty">正在加载实验结果…</p>
          )}
          {selectedExp && !toast && activeResult && page === "trace" && (
            <TracePanel key={selectedExp.id} rows={visible} selected={selected} onSelect={selectRun} onClearFilter={clearRunFilter} />
          )}
          {selectedExp && !toast && page === "evaluation" && (activeResult || !selectedRunCount) && (
            <EvalPanel
              details={{
                rows: visible, selected, filtered: filter !== "all" || order !== "original",
                onView: viewTrace, onClearFilter: clearRunFilter,
              }}
              metadata={selectedExp.metadata}
              summary={selectedExp.result_summary} repetitions={selectedExp.repetitions}
              benchmark={selectedBench} records={records} agent={selectedAgent}
              experimentDatasetName={selectedExp.dataset_name} datasetVersionId={selectedVersion}
              projectName={selectedExp.project_name} testedAgentModel={testedAgentModels.join("、")}
            />
          )}
        </>
      )}

      <section className="workspace-view" aria-labelledby="dataset-page-title" hidden={page !== "datasets"}>
        <div className="workspace-result-header console-page-heading">
          <h1 id="dataset-page-title">智能体评测</h1>
        </div>
        <DatasetWorkshop
          active={page === "datasets"}
          requestedDatasetId={page === "datasets" ? requestedId : null}
          experiments={generatedExperiments}
          runs={runs.filter((run) => Boolean(run.version_id))}
          runsError={runsError}
          agentName={generatedAgentName}
          onRun={(dataset, name, jobId, versionId, agentId) => setRunDialog({ dataset, generatedName: name, jobId, versionId, agentId })}
          onAgentsChanged={runState.refreshAdapters}
          onExperimentSelect={(id) => navigate("evaluation", id)}
        />
      </section>

      {page && runDialog ? (
        <BenchmarkRunDialog
          key={runDialog.jobId ?? runDialog.dataset}
          dataset={runDialog.dataset}
          name={runDialog.generatedName ?? benchmarkName(runDialog.dataset)}
          generated={generatedDialog}
          initialVersionId={runDialog.versionId}
          pinnedAgentId={runDialog.agentId}
          agents={generatedDialog ? adapters : options && (options[runDialog.dataset] ?? []).map((id) => ({ id, label: `${agentDisplayName(id)}（${id}）` }))}
          capabilities={capabilities}
          refreshCapabilities={refreshCapabilities}
          agentsError={generatedDialog ? adaptersError : optionsError}
          experiments={generatedDialog
            ? generatedExperiments.filter((experiment) => experiment.dataset_id === runDialog.dataset)
            : runBenchmark ? benchExperiments(runBenchmark, benchmarkExperiments) : []}
          run={selectedJob}
          versionError={experiments.find((exp) => exp.id === selectedJob?.experiment_id)?.versionError}
          onClose={() => setRunDialog(null)}
          onSubmitted={onNewRun}
          onCreate={() => setRunDialog({ ...runDialog, jobId: undefined })}
          onViewResult={viewResult}
        />
      ) : null}

    </main>
  );
}
