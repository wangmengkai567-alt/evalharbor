import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  benchmarkRunLabel,
  getGeneratedRequirements,
  type GeneratedRequirements,
  isBenchmarkRunComplete,
  isBenchmarkRunActive,
  startBenchmarkRun,
  type BenchmarkRun,
  type Capabilities,
  type BenchmarkRunRequest,
  type RunAgentOption,
} from "../api/benchmarkRuns";
import { datasetVersionLabel, listSavedDatasetVersions, type SavedDatasetVersion } from "../api/generatedDatasets";
import type { ProfileChoice } from "../api/modelProfiles";
import { ProfileSelect, useProfiles } from "./ProfileSelect";
import type { ExperimentSummary } from "../api/types";
import { agentDisplayName, dbAgentFromExperiment } from "../utils/dbIdentity";
import { BenchmarkAvailability } from "./BenchmarkAvailability";
import { runLabel } from "./TraceControls";

interface Props {
  dataset: string;
  name: string;
  generated: boolean;
  agents: RunAgentOption[] | null;
  agentsError?: string;
  capabilities: Capabilities | null;
  refreshCapabilities: () => void;
  experiments: ExperimentSummary[];
  run: BenchmarkRun | undefined;
  versionError?: string;
  onClose: () => void;
  onSubmitted: (run: BenchmarkRun) => void;
  onViewResult: (experimentId: string, panel: 1 | 2) => void;
}

function createSubmissionId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function BenchmarkRunDialog({
  dataset, name, generated, agents, agentsError, capabilities, refreshCapabilities, experiments, run, versionError, onClose, onSubmitted, onViewResult,
}: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const attempt = useRef<{ snapshot: string; id: string } | null>(null);
  const submittingRef = useRef(false);
  const [agentId, setAgentId] = useState(run?.agent ?? "");
  const [n, setN] = useState(typeof run?.n === "number" ? String(run.n) : "1");
  const [versionId, setVersionId] = useState(run?.version_id ?? "");
  const [versions, setVersions] = useState<SavedDatasetVersion[] | null>(null);
  const [versionsError, setVersionsError] = useState("");
  const [historyId, setHistoryId] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const busy = submitting || Boolean(run && isBenchmarkRunActive(run));
  const profiles = useProfiles();
  const capability = capabilities?.benchmarks[dataset];
  const [target, setTarget] = useState<ProfileChoice>();
  const [judge, setJudge] = useState<ProfileChoice>();
  const [requirements, setRequirements] = useState<GeneratedRequirements>();
  const [requirementError, setRequirementError] = useState("");
  const selectedAgent = agentId ? agents?.find(({ id }) => id === agentId) : agents?.[0];
  const needsTarget = !generated || selectedAgent?.accepts_model;
  const recorded = run?.snapshot;
  const selectedVersion = versions?.find(({ version_id }) => version_id === versionId);
  const history = generated
    ? experiments.filter((entry) => selectedVersion && entry.dataset_id === dataset && entry.dataset_version_id === selectedVersion.version_id)
    : experiments;
  const selectedHistory = history.find(({ id }) => id === historyId) ?? history[0];
  const showRunForm = generated || Boolean(agents?.length);
  const canRun = Boolean(selectedAgent && (!needsTarget || target)
    && (!generated || (selectedVersion && requirements && (!requirements.needs_judge || judge))));

  useEffect(() => {
    if (!generated || !versionId) return;
    const controller = new AbortController();
    setRequirementError("");
    setRequirements(undefined);
    setJudge(undefined);
    void getGeneratedRequirements(dataset, versionId, controller.signal).then(
      (value) => { if (!controller.signal.aborted) setRequirements(value); },
      (error: Error) => { if (!controller.signal.aborted) setRequirementError(error.message); },
    );
    return () => controller.abort();
  }, [dataset, versionId, generated]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  useEffect(() => {
    if (!generated) return;
    const controller = new AbortController();
    void listSavedDatasetVersions(dataset, controller.signal).then(
      (value) => { if (!controller.signal.aborted) setVersions(value); },
      (error: Error) => { if (!controller.signal.aborted) setVersionsError(error.message); },
    );
    return () => controller.abort();
  }, [dataset, generated]);

  async function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || submittingRef.current || !selectedAgent || !canRun) return;

    let request: BenchmarkRunRequest;
    if (generated) {
      if (!selectedVersion) return;
      request = {
        dataset, agent: selectedAgent.id, n: "all", version_id: selectedVersion.version_id,
        model_profile: needsTarget ? target : undefined, judge_profile: judge,
      };
    } else {
      const sampleCount = Number(n);
      if (!Number.isSafeInteger(sampleCount) || sampleCount < 1) return;
      if (!target) return;
      request = { dataset, agent: selectedAgent.id, n: sampleCount, model_profile: target };
    }
    const snapshot = JSON.stringify(request);
    const previous = attempt.current;
    const submission = previous?.snapshot === snapshot ? previous : { snapshot, id: createSubmissionId() };
    attempt.current = submission;

    submittingRef.current = true;
    setSubmitting(true);
    setSubmitError("");
    try {
      const submitted = await startBenchmarkRun(request, submission.id);
      attempt.current = null;
      onSubmitted(submitted);
    } catch (error) {
      if (!generated) {
        refreshCapabilities();
        profiles.reload();
        setTarget(undefined);
      }
      setSubmitError(`提交实验失败。${error instanceof Error ? error.message : String(error)}`);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  const resultId = run?.experiment_id;
  return (
    <dialog ref={dialogRef} className="bench-run-dialog" aria-labelledby="bench-run-title" onClose={onClose}>
      <h2 id="bench-run-title">{run ? "实验任务" : generated ? "运行评测" : "基准详情"}</h2>
      <p className="bench-run-name">{name}</p>
      {run ? (
        <div className="bench-run-detail" role={run.status === "error" ? "alert" : "status"}>
          <strong>{benchmarkRunLabel(run)}</strong>
          <span>
            {run.version_id && recorded ? recorded.agent : agentDisplayName(run.agent)}
            {" · "}{run.version_id ? `提交${datasetVersionLabel(run.version_id)}` : run.n === "all" ? "全部样本" : `${run.n} 道题`}
          </span>
          {[recorded?.model_profile, recorded?.judge_profile].map((p) => p &&
            <span key={p.id}>{p.purpose === "judge" ? "裁判" : "被测"} · {p.name} · v{p.version} · {p.model}</span>)}
          <p>{run.status === "done" && !isBenchmarkRunComplete(run) ? "历史任务缺少完整性记录。" : run.message}</p>
          {run.summary && (
            <p>
              计划 {run.summary.planned} 次，已记录 {run.summary.recorded} 次，执行成功 {run.summary.succeeded} 次。
              <br />
              主评分 {run.summary.metric} · 已计算 {run.summary.calculated}，提交成功 {run.summary.submitted}，
              已保存 {run.summary.persisted}，有效 {run.summary.valid}。
              {run.summary.unconfirmed > 0 && (
                <>有 {run.summary.unconfirmed} 次主评分未收到提交确认。</>
              )}
              {run.summary.missing + run.summary.duplicates + run.summary.unexpected > 0 && (
                <>缺失 {run.summary.missing}，重复 {run.summary.duplicates}，计划外 {run.summary.unexpected}。</>
              )}
            </p>
          )}
          {versionError ? <p role="alert">{versionError}</p> : resultId ? (
            <button type="button" onClick={() => onViewResult(resultId, isBenchmarkRunComplete(run) ? 2 : 1)}>
              {isBenchmarkRunComplete(run) ? "查看评估" : "查看轨迹"}
            </button>
          ) : null}
        </div>
      ) : null}

      {!generated && <BenchmarkAvailability dataset={dataset} capabilities={capabilities} error={agentsError}
        onRefresh={() => {
          setSubmitError("");
          refreshCapabilities();
          profiles.reload();
          setTarget(undefined);
        }} />}

      <form onSubmit={(event) => void start(event)}>
        {showRunForm ? (
          <fieldset className="bench-run-setup" disabled={busy}>
            {generated ? (
              <label>可选版本
                <select required value={selectedVersion?.version_id ?? ""} disabled={!versions?.length} onChange={(event) => setVersionId(event.currentTarget.value)}>
                  {!versions?.length ? <option value="">{versions === null && !versionsError ? "正在加载版本…" : "暂无可用版本"}</option> : null}
                  {versions?.length && !selectedVersion ? (
                    <option value="" disabled>{versionId ? "原版本不可用，请重新选择" : "请选择运行版本"}</option>
                  ) : null}
                  {versions?.map(({ version_id }) => <option key={version_id} value={version_id}>{datasetVersionLabel(version_id)}</option>)}
                </select>
              </label>
            ) : null}
            <label>{generated ? "智能体适配器" : "智能体框架"}
              <select value={selectedAgent?.id ?? ""} disabled={!agents?.length} onChange={(event) => setAgentId(event.currentTarget.value)}>
                {!agents?.length ? <option value="">{agents === null && !agentsError ? "正在加载适配器…" : "暂无可用选项"}</option> : null}
                {agents?.length && !selectedAgent ? <option value="" disabled>原选项已停用，请重新选择</option> : null}
                {agents?.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
              </select>
            </label>
            {needsTarget && <ProfileSelect state={profiles} purpose="target" value={target} onChange={setTarget} />}
            {selectedVersion && !requirements && !requirementError && <small>正在核对评分要求…</small>}
            {requirementError && <span role="alert">{requirementError}</span>}
            {requirements?.needs_judge && <ProfileSelect state={profiles} purpose="judge" value={judge}
              onChange={setJudge} excludeModel={requirements.generator_model} />}
            {requirements && !requirements.needs_judge && <small>全部用例按固定答案评分，无需裁判模型。</small>}
            {generated ? null : (
              <label>样本数
                <input type="number" min={1} max={capability?.samples ?? undefined} step={1} required value={n} onChange={(event) => setN(event.currentTarget.value)} />
              </label>
            )}
          </fieldset>
        ) : null}
        {selectedHistory ? (
          <div className="bench-run-history">
            <label>历史实验
              <select value={selectedHistory.id} onChange={(event) => setHistoryId(event.currentTarget.value)}>
                {history.map((experiment) => {
                  const framework = dbAgentFromExperiment(experiment);
                  return <option key={experiment.id} value={experiment.id}>
                    {experiment.dataset_version_id && `${datasetVersionLabel(experiment.dataset_version_id)} · `}{runLabel(experiment)}{framework ? ` · ${agentDisplayName(framework.label)}` : ""}
                  </option>;
                })}
              </select>
            </label>
            <button type="button" onClick={() => onViewResult(selectedHistory.id, 2)}>查看历史实验</button>
          </div>
        ) : <p className="muted">暂无历史实验</p>}
        {generated && agents?.length === 0 && !agentsError ? (
          <p className="muted">请先在服务端配置 A2E_GENERATED_DATASET_ADAPTERS。</p>
        ) : null}
        {submitError || agentsError || versionsError ? (
          <p className="bench-run-error" role="alert">{submitError || agentsError || versionsError}</p>
        ) : null}
        <div className="bench-run-actions">
          <button type="button" onClick={() => dialogRef.current?.close()}>关闭</button>
          {showRunForm ? (
            <button type="submit" className="bench-run-start" disabled={busy || !canRun}>
              {submitting ? "正在提交…" : "开始实验"}
            </button>
          ) : null}
        </div>
      </form>
    </dialog>
  );
}
