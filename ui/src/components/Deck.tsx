import { useCallback, useEffect, useMemo, useState } from "react";
import { isBenchmarkRunActive, type BenchmarkRun } from "../api/benchmarkRuns";
import { datasetVersionLabel } from "../api/generatedDatasets";
import { getExperimentContext, getExperimentJson } from "../api/experiments";
import type { AgentInfo, ExperimentContext, ExperimentRecord, ExperimentSummary } from "../api/types";
import { benchmarksFromExperiments, benchExperiments, benchmarkDisplayName, benchKey, normKey } from "../data/benchmarks";
import { useBenchmarkRuns } from "../hooks/useBenchmarkRuns";
import { useDeck } from "../hooks/useDeck";
import { defaultSelection } from "../utils/eval";
import { applyModelPricing } from "../utils/pricing";
import {
  agentDisplayName,
  dbAgentFromExperiment,
  dbTestedAgentModelNamesForSelection,
} from "../utils/dbIdentity";
import { BenchmarkRunDialog } from "./BenchmarkRunDialog";
import { BenchmarkRunList } from "./BenchmarkRunList";
import { BenchmarkTree } from "./BenchmarkTree";
import { DatasetWorkshop } from "./DatasetWorkshop";
import { EvalPanel } from "./EvalPanel";
import { TraceControls } from "./TraceControls";
import { TracePanel } from "./TracePanel";

interface Props {
  experiments: ExperimentSummary[];
  initialExperimentId: string | null;
  onBack: () => void;
  onRefreshExperiments: () => void;
}

function runCount(experiment: ExperimentSummary) {
  return (experiment.successful_run_count ?? 0) + (experiment.failed_run_count ?? 0);
}

export function Deck({ experiments, initialExperimentId, onBack, onRefreshExperiments }: Props) {
  const { activePanel, setPanel, panels } = useDeck();
  const availableExperiments = useMemo(() => experiments.filter((exp) => runCount(exp) > 0), [experiments]);
  const benchmarkExperiments = useMemo(
    () => availableExperiments.filter((exp) => exp.metadata?.dataset_source !== "generated"),
    [availableExperiments],
  );
  const generatedExperiments = availableExperiments.filter((exp) => exp.metadata?.dataset_source === "generated");
  const benchmarks = useMemo(() => benchmarksFromExperiments(benchmarkExperiments), [benchmarkExperiments]);
  const [selection, setSelection] = useState<{ experimentId: string } | null>(null);
  const selectedId = selection?.experimentId ?? null;
  const [result, setResult] = useState<{
    experimentId: string;
    records: ExperimentRecord[];
    context: ExperimentContext;
  } | null>(null);
  const [toast, setToast] = useState("");
  const [activeSample, setActiveSample] = useState(0);
  const { options, optionsError, adapters, adaptersError, runs, runsError, track } = useBenchmarkRuns();
  const runnableBenchmarks = useMemo(() => new Set(Object.keys(options)), [options]);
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

  const selectedExp = availableExperiments.find((exp) => exp.id === selectedId) ?? null;
  const selectedBench = benchmarks.find((b) => selectedId && b.experimentIds?.includes(selectedId)) ?? null;
  const selectedAgent = selectedExp ? dbAgentFromExperiment(selectedExp) : null;
  const selectedVersion = selectedExp?.metadata?.dataset_source === "generated"
    ? selectedExp.dataset_version_id
    : undefined;
  const selectedDatasetName = selectedBench ? benchmarkDisplayName(selectedBench) : selectedExp?.dataset_name;
  const selectedRunCount = selectedExp ? runCount(selectedExp) : 0;
  const activeResult = result?.experimentId === selectedId ? result : null;
  const context = activeResult?.context ?? null;
  const testedAgentModels = dbTestedAgentModelNamesForSelection(selectedExp, context, activeResult?.records ?? []);
  const testedAgentModel = testedAgentModels[0];
  const records = useMemo(
    () => applyModelPricing(activeResult?.records ?? [], testedAgentModel),
    [activeResult, testedAgentModel],
  );

  const matchingExperiments = useMemo(() => {
    if (selectedBench) return benchExperiments(selectedBench, availableExperiments);
    return availableExperiments.filter((exp) => exp.dataset_id === selectedExp?.dataset_id);
  }, [availableExperiments, selectedBench, selectedExp?.dataset_id]);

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

  const selectExperiment = useCallback(
    (experimentId: string, navigate: boolean) => {
      setSelection({ experimentId });
      setActiveSample(0);
      if (navigate) setPanel(1);
    },
    [setPanel],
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
    const run = runs.find(({ id }) => id === autoOpenJobId);
    if (!run || isBenchmarkRunActive(run)) return;
    setAutoOpenJobId(null);
    if (run.status === "done" && run.experiment_id) viewResult(run.experiment_id, 2);
  }, [autoOpenJobId, runs, viewResult]);

  useEffect(() => {
    if (!requestedResult || !availableExperiments.some((experiment) => experiment.id === requestedResult.id)) return;
    selectExperiment(requestedResult.id, false);
    setPanel(requestedResult.panel);
    setRunDialog(null);
    setRequestedResult(null);
  }, [availableExperiments, requestedResult, selectExperiment, setPanel]);

  useEffect(() => {
    if (selectedId) return;
    const experiment = initialExperimentId
      ? availableExperiments.find((exp) => exp.id === initialExperimentId)
      : defaultSelection(availableExperiments, benchmarks)?.exp;
    if (experiment) selectExperiment(experiment.id, Boolean(initialExperimentId));
  }, [selectedId, initialExperimentId, availableExperiments, benchmarks, selectExperiment]);

  useEffect(() => {
    if (!selection || selectedRunCount === 0) return;
    let cancelled = false;
    setToast("");

    async function loadResults(experimentId: string) {
      try {
        const records = await getExperimentJson(experimentId);
        if (cancelled) return;
        const context = await getExperimentContext(experimentId, records);
        if (!cancelled) setResult({ experimentId, records, context });
      } catch (e) {
        if (!cancelled) setToast(`加载实验结果失败。${e instanceof Error ? e.message : String(e)}`);
      }
    }

    void loadResults(selection.experimentId);
    return () => {
      cancelled = true;
    };
  }, [selection, selectedRunCount]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (activePanel !== 1 || !records.length || e.defaultPrevented) return;
      if (e.target instanceof HTMLElement && e.target.closest("button, select, input, textarea, [contenteditable]")) return;
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      setActiveSample((cur) => {
        const next = Math.max(0, Math.min(records.length - 1, cur + (e.key === "ArrowDown" ? 1 : -1)));
        return next;
      });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activePanel, records.length]);

  return (
    <div className="workspace">
      <header className="topbar">
        <div className="topbar-inner">
          <button type="button" className="topbar-home" onClick={onBack}>
            <span aria-hidden="true">←</span>
            首页
          </button>
          <div className="topbar-brand">
            <strong>A²E</strong>
            <span>智能体评测</span>
          </div>
          {selectedExp ? (
            <TraceControls
              benchmarkName={selectedVersion
                ? `${selectedExp.dataset_name} · ${datasetVersionLabel(selectedVersion)}`
                : selectedDatasetName ?? selectedExp.dataset_name}
              runOptions={runOptions}
              agentOptions={agentOptions}
              selectedAgent={selectedAgent}
              selectedExperimentId={selectedExp.id}
              onRunChange={(id) => selectExperiment(id, false)}
            />
          ) : null}
        </div>
        <nav className="segmented" aria-label="工作区视图切换">
          {panels.map((label, index) => (
            <button
              key={label}
              type="button"
              className={`seg${activePanel === index ? " active" : ""}`}
              aria-controls={`workspace-view-${index}`}
              aria-pressed={activePanel === index}
              onClick={() => setPanel(index)}
            >
              {label}
            </button>
          ))}
        </nav>
      </header>

      <main className="workspace-content">
        <section id="workspace-view-0" className="workspace-view" aria-label="任务" hidden={activePanel !== 0}>
          <BenchmarkRunList
            runs={runs.filter((run) => !run.version_id)}
            datasetName={benchmarkName}
            error={runsError || optionsError}
            onOpen={(run) => setRunDialog({ dataset: run.dataset, jobId: run.id })}
          />
          <BenchmarkTree
            benchmarks={benchmarks}
            experiments={benchmarkExperiments}
            selectedKey={selectedBench ? normKey(benchKey(selectedBench)) : null}
            runnableBenchmarks={runnableBenchmarks}
            onStartBenchmark={(dataset) => setRunDialog({ dataset })}
            onSelect={(_, exp) => selectExperiment(exp.id, true)}
          />
        </section>
        <section id="workspace-view-1" className="workspace-view" aria-label="轨迹" hidden={activePanel !== 1}>
          <TracePanel
            records={records}
            emptyMessage={selectedId && !activeResult ? "正在加载实验结果…" : undefined}
            activeSample={activeSample}
            onActiveSampleChange={setActiveSample}
          />
        </section>
        <section id="workspace-view-2" className="workspace-view" aria-label="评估" hidden={activePanel !== 2}>
          <EvalPanel
            benchmark={selectedBench}
            records={records}
            context={context}
            agent={selectedAgent}
            experimentDatasetName={selectedExp?.dataset_name}
            datasetVersionId={selectedVersion}
            projectName={selectedExp?.project_name}
            testedAgentModel={testedAgentModels.join("、")}
          />
        </section>
        <section id="workspace-view-3" className="workspace-view" aria-label="生成测试集" hidden={activePanel !== 3}>
          <DatasetWorkshop
            active={activePanel === 3}
            experiments={generatedExperiments}
            runs={runs.filter((run) => Boolean(run.version_id))}
            runsError={runsError}
            agentName={generatedAgentName}
            onRun={(dataset, name, jobId) => setRunDialog({ dataset, generatedName: name, jobId })}
            onExperimentSelect={(id) => viewResult(id, 2)}
          />
        </section>
      </main>

      {runDialog ? (
        <BenchmarkRunDialog
          key={runDialog.dataset}
          dataset={runDialog.dataset}
          name={runDialog.generatedName ?? benchmarkName(runDialog.dataset)}
          generated={generatedDialog}
          agents={generatedDialog ? adapters : (options[runDialog.dataset] ?? []).map((id) => ({ id, label: `${agentDisplayName(id)}（${id}）` }))}
          agentsError={generatedDialog ? adaptersError : undefined}
          experiments={generatedDialog
            ? generatedExperiments.filter((experiment) => experiment.dataset_id === runDialog.dataset)
            : runBenchmark ? benchExperiments(runBenchmark, benchmarkExperiments) : []}
          run={selectedJob}
          onClose={() => setRunDialog(null)}
          onSubmitted={onNewRun}
          onViewResult={viewResult}
        />
      ) : null}

      <div className={`toast${toast ? " show" : ""}`} role="status">{toast}</div>
    </div>
  );
}
