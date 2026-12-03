import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  benchmarkRunStatusLabels,
  isBenchmarkRunActive,
  startBenchmarkRun,
  type BenchmarkRun,
  type BenchmarkRunRequest,
} from "../api/benchmarkRuns";
import type { ExperimentSummary } from "../api/types";
import { agentDisplayName, dbAgentFromExperiment } from "../utils/dbIdentity";
import { runLabel } from "./TraceControls";

interface Props {
  dataset: string;
  benchmarkName: string;
  agents: string[];
  experiments: ExperimentSummary[];
  run: BenchmarkRun | undefined;
  onClose: () => void;
  onSubmitted: (run: BenchmarkRun) => void;
  onViewResult: (experimentId: string, panel: 1 | 2) => void;
}

function createSubmissionId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function BenchmarkRunDialog({
  dataset, benchmarkName, agents, experiments, run, onClose, onSubmitted, onViewResult,
}: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const attempt = useRef<{ request: BenchmarkRunRequest; id: string } | null>(null);
  const submittingRef = useRef(false);
  const [agent, setAgent] = useState(run && agents.includes(run.agent) ? run.agent : (agents[0] ?? ""));
  const [n, setN] = useState(typeof run?.n === "number" ? String(run.n) : "1");
  const [historyId, setHistoryId] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const busy = submitting || Boolean(run && isBenchmarkRunActive(run));
  const selectedHistory = experiments.find(({ id }) => id === historyId) ?? experiments[0];

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  async function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || submittingRef.current) return;
    const sampleCount = Number(n);
    if (!Number.isSafeInteger(sampleCount) || sampleCount < 1 || !agents.includes(agent)) return;

    const request = { dataset, agent, n: sampleCount };
    const previous = attempt.current;
    const sameRequest = previous?.request.agent === agent && previous.request.n === sampleCount;
    const submission = sameRequest ? previous : { request, id: createSubmissionId() };
    attempt.current = submission;

    submittingRef.current = true;
    setSubmitting(true);
    setSubmitError("");
    try {
      const submitted = await startBenchmarkRun(request, submission.id);
      attempt.current = null;
      onSubmitted(submitted);
    } catch (error) {
      setSubmitError(`提交实验失败。${error instanceof Error ? error.message : String(error)}`);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  return (
    <dialog ref={dialogRef} className="bench-run-dialog" aria-labelledby="bench-run-title" onClose={onClose}>
      <h2 id="bench-run-title">{run ? "实验任务" : "新建实验"}</h2>
      <p className="bench-run-name">{benchmarkName}</p>
      {run ? (
        <div className="bench-run-detail" role={run.status === "error" ? "alert" : "status"}>
          <strong>{benchmarkRunStatusLabels[run.status]}</strong>
          <span>{agentDisplayName(run.agent)} · {run.n === "all" ? "全部样本" : `${run.n} 道题`}</span>
          <p>{run.message}</p>
          {run.experiment_id ? (
            <button type="button" onClick={() => onViewResult(run.experiment_id!, run.status === "done" ? 2 : 1)}>
              {run.status === "done" ? "查看评估" : "查看轨迹"}
            </button>
          ) : null}
        </div>
      ) : null}
      {selectedHistory ? (
        <div className="bench-run-history">
          <label>
            历史实验
            <select value={selectedHistory.id} onChange={(event) => setHistoryId(event.currentTarget.value)}>
              {experiments.map((experiment) => {
                const framework = dbAgentFromExperiment(experiment);
                return <option key={experiment.id} value={experiment.id}>
                  {runLabel(experiment)}{framework ? ` · ${agentDisplayName(framework.label)}` : ""}
                </option>;
              })}
            </select>
          </label>
          <button type="button" onClick={() => onViewResult(selectedHistory.id, 2)}>查看历史实验</button>
        </div>
      ) : <p className="muted">暂无历史实验</p>}
      <form onSubmit={(event) => void start(event)}>
        {agents.length ? (
          <fieldset className="bench-run-setup" disabled={busy}>
            <label>智能体框架
              <select value={agent} onChange={(event) => setAgent(event.currentTarget.value)}>
                {agents.map((id) => <option key={id} value={id}>{agentDisplayName(id)}（{id}）</option>)}
              </select>
            </label>
            <label>样本数
              <input type="number" min={1} step={1} required value={n} onChange={(event) => setN(event.currentTarget.value)} />
            </label>
          </fieldset>
        ) : null}
        {submitError ? <p className="bench-run-error" role="alert">{submitError}</p> : null}
        <div className="bench-run-actions">
          <button type="button" onClick={() => dialogRef.current?.close()}>关闭</button>
          {agents.length ? (
            <button type="submit" className="bench-run-start" disabled={busy}>
              {submitting ? "正在提交…" : "开始实验"}
            </button>
          ) : null}
        </div>
      </form>
    </dialog>
  );
}
