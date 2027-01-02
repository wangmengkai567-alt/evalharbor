import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  benchmarkRunLabel,
  getGeneratedRequirements,
  type GeneratedRequirements,
  isBenchmarkRunComplete,
  isBenchmarkRunActive,
  previewBenchmarkRun,
  startBenchmarkRun,
  type RunPreview,
  type BenchmarkRun,
  type Capabilities,
  type BenchmarkRunRequest,
  type RunAgentOption,
} from "../api/benchmarkRuns";
import { datasetVersionLabel } from "../api/generatedDatasets";
import { useDatasetVersions } from "../hooks/useDatasetVersions";
import type { ProfileChoice } from "../api/modelProfiles";
import { cancelJob } from "../api/jobs";
import { ProfileSelect, useProfiles } from "./ProfileSelect";
import type { ExperimentSummary } from "../api/types";
import { agentDisplayName, dbAgentFromExperiment } from "../utils/dbIdentity";
import { MetricPicker, MetricScope } from "./MetricPicker";
import type { ExtensionChoice } from "../api/evaluations";
import { ApiError } from "../api/client";
import { ExperimentSettings, RunParameters, readSettings } from "./ExperimentSettings";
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
  initialVersionId?: string;
  pinnedAgentId?: string;
  onClose: () => void;
  onSubmitted: (run: BenchmarkRun) => void;
  onCreate: () => void;
  onViewResult: (experimentId: string, panel: 1 | 2) => void;
}

export function BenchmarkRunDialog({
  dataset, name, generated, agents, agentsError, capabilities, refreshCapabilities, experiments, run, versionError, initialVersionId, pinnedAgentId, onClose, onSubmitted, onCreate, onViewResult,
}: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [confirmation, setConfirmation] = useState<{ request: BenchmarkRunRequest; preview: RunPreview }>();
  const [extensions, setExtensions] = useState<ExtensionChoice>();
  const [cancelling, setCancelling] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const submittingRef = useRef(false);
  const [agentId, setAgentId] = useState(run?.agent ?? pinnedAgentId ?? "");
  const [versionId, setVersionId] = useState(run?.version_id ?? initialVersionId ?? "");
  const { versions, error: versionsError, retry: retryVersions } = useDatasetVersions(!run && generated ? dataset : "");
  const [historyId, setHistoryId] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const busy = submitting || Boolean(run && isBenchmarkRunActive(run));
  const capability = capabilities?.benchmarks[dataset];
  const [model, setModel] = useState<ProfileChoice>();
  const [judge, setJudge] = useState<ProfileChoice>();
  const [requirements, setRequirements] = useState<GeneratedRequirements>();
  const [requirementError, setRequirementError] = useState("");
  const selectedAgent = agentId ? agents?.find(({ id }) => id === agentId) : agents?.[0];
  const profiles = useProfiles(!run && (!generated || requirements?.needs_judge === true));
  const recorded = run?.snapshot;
  const selectedVersion = versions?.find(({ version_id }) => version_id === versionId);
  const history = generated
    ? experiments.filter((entry) => selectedVersion && entry.dataset_id === dataset && entry.dataset_version_id === selectedVersion.version_id)
    : experiments;
  const selectedHistory = history.find(({ id }) => id === historyId) ?? history[0];
  const showRunForm = !run && (generated || Boolean(agents?.length));
  const canRun = Boolean(selectedAgent
    && (generated ? selectedVersion && requirements && (!requirements.needs_judge || judge) : model));

  useEffect(() => {
    if (run || !generated || !versionId) return;
    const controller = new AbortController();
    setRequirementError("");
    setRequirements(undefined);
    setJudge(undefined);
    void getGeneratedRequirements(dataset, versionId, controller.signal).then(
      (value) => { if (!controller.signal.aborted) setRequirements(value); },
      (error: Error) => { if (!controller.signal.aborted) setRequirementError(error.message); },
    );
    return () => controller.abort();
  }, [dataset, versionId, generated, run]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  async function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || submittingRef.current) return;
    const form = event.currentTarget;
    submittingRef.current = true;
    setSubmitting(true);
    setSubmitError("");
    try {
      if (confirmation) {
        const submitted = await startBenchmarkRun(confirmation.request, confirmation.preview);
        setConfirmation(undefined);
        setUncertain(false);
        onSubmitted(submitted);
        return;
      }
      if (!selectedAgent || !canRun) return;
      let request: BenchmarkRunRequest;
      if (generated && selectedVersion) {
        request = {
          dataset, agent: selectedAgent.id, n: "all", version_id: selectedVersion.version_id,
          use_agent_dataset: pinnedAgentId ? true : undefined,
          judge_profile: requirements?.needs_judge ? judge : undefined,
        };
      } else if (!generated && model) {
        request = { dataset, agent: selectedAgent.id, model_profile: model, ...readSettings(form) };
      } else return;
      if (extensions) {
        if (!extensions.metrics.length) {
          setSubmitError("请至少选择一个扩展指标。");
          return;
        }
        request.extensions = extensions;
      }
      const preview = await previewBenchmarkRun(request);
      setConfirmation({ request, preview });
      dialogRef.current?.scrollTo(0, 0);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (confirmation && (!(error instanceof ApiError) || error.status >= 500)) {
        setUncertain(true);
        setSubmitError("未收到提交确认。可用原标识重试，避免重复运行。");
        return;
      }
      setConfirmation(undefined);
      setUncertain(false);
      setSubmitError(message);
      if (error instanceof ApiError && error.field) {
        const field = form.elements.namedItem(error.field);
        if (field instanceof HTMLElement) {
          const section = field.closest("details");
          if (section) section.open = true;
          requestAnimationFrame(() => {
            field.focus();
            if (field instanceof HTMLInputElement) {
              field.setCustomValidity(message);
              field.reportValidity();
            }
          });
        }
      } else if (error instanceof ApiError && [409, 422].includes(error.status)) {
        if (!generated) refreshCapabilities();
        setJudge(undefined);
        setModel(undefined);
        profiles.reload();
      }
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  const resultId = run?.experiment_id;
  return (
    <dialog ref={dialogRef} className="bench-run-dialog experiment-dialog" aria-labelledby="bench-run-title" onClose={onClose} onCancel={(event) => { if (submitting) event.preventDefault(); }}>
      <h2 id="bench-run-title">{run ? "实验任务" : confirmation ? "确认运行" : generated ? "运行评测" : "基准详情"}</h2>
      <p className="bench-run-name">{name}</p>
      {run ? (
        <div className="bench-run-detail" role={run.status === "error" ? "alert" : "status"}>
          <strong>{benchmarkRunLabel(run)}</strong>
          <span>
            {run.version_id && recorded ? recorded.agent : agentDisplayName(run.agent)}
            {" · "}{run.version_id ? `提交${datasetVersionLabel(run.version_id)}` : run.n === "all" ? "全部样本" : `${run.n} 道题`}
          </span>
          {recorded?.budget_sources ? <details><summary>运行参数</summary><RunParameters data={recorded} /></details> :
            recorded?.judge_profile && <span>裁判 · {recorded.judge_profile.name} · v{recorded.judge_profile.version} · {recorded.judge_profile.model}</span>}
          <p>{run.status === "done" && !isBenchmarkRunComplete(run) ? "历史任务缺少完整性记录。" : run.message}</p>
          {isBenchmarkRunActive(run) && run.status !== "cancelling" && <button type="button"
            disabled={cancelling} onClick={async () => {
              if (!window.confirm("确认取消任务？已保存的结果会保留，已发出的请求仍可能计费。")) return;
              setCancelling(true);
              try {
                await cancelJob(run.id);
              } catch (e) {
                setSubmitError((e as Error).message);
                setCancelling(false);
              }
            }}>{cancelling ? "取消中" : "取消任务"}</button>}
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
          {recorded?.extensions && resultId && !isBenchmarkRunComplete(run) && !busy && !versionError &&
            <p>自动评测未启动。请核对已记录的运行范围。
              <button type="button" onClick={() => onViewResult(resultId, 2)}>进入评估分析补评</button>
            </p>}
          {versionError ? <p role="alert">{versionError}</p> : resultId ? (
            <button type="button" onClick={() => onViewResult(resultId, isBenchmarkRunComplete(run) ? 2 : 1)}>
              {isBenchmarkRunComplete(run) ? "查看评估" : "查看轨迹"}
            </button>
          ) : null}
        </div>
      ) : null}

      {!run && !confirmation && !generated && <BenchmarkAvailability dataset={dataset} capabilities={capabilities} error={agentsError}
        onRefresh={() => {
          setSubmitError("");
          setModel(undefined);
          profiles.reload();
          refreshCapabilities();
        }} />}

      <form onSubmit={(event) => void start(event)} onInputCapture={(event) => {
        if (event.target instanceof HTMLInputElement) event.target.setCustomValidity("");
        setSubmitError("");
      }}>
        {confirmation && <>
          <RunParameters data={confirmation.preview.snapshot} />
          {confirmation.preview.snapshot.extensions && <>
            <strong>自动扩展评测</strong>
            <MetricScope info={confirmation.preview.snapshot.extensions}
              limit={confirmation.preview.snapshot.extensions.run_limit} />
          </>}
          <p className="muted">确认后将发送测试用例给智能体并评分，可能消耗额度。</p>
        </>}
        <div hidden={Boolean(confirmation || run)}>
          {showRunForm ? (
            <fieldset className="bench-run-setup" disabled={busy || Boolean(confirmation)}>
              <legend>基本设置</legend>
              {generated && pinnedAgentId && versionId && <p>{datasetVersionLabel(versionId)} · {selectedAgent?.label ?? "智能体暂不可运行"}</p>}
              {generated && !pinnedAgentId ? (
                <label>可选版本
                  <select required value={selectedVersion?.version_id ?? ""} disabled={!versions?.length} onChange={(event) => { setRequirements(undefined); setVersionId(event.currentTarget.value); }}>
                    {!versions?.length ? <option value="">{versionsError ? "版本加载失败" : !versions ? "正在加载版本…" : "暂无可用版本"}</option> : null}
                    {versions?.length && !selectedVersion ? (
                      <option value="" disabled>{versionId ? "原版本不可用，请重新选择" : "请选择运行版本"}</option>
                    ) : null}
                    {versions?.map(({ version_id }) => <option key={version_id} value={version_id}>{datasetVersionLabel(version_id)}</option>)}
                  </select>
                </label>
              ) : null}
              {versionsError && <p className="bench-run-error" role="alert">
                无法加载测试集版本。{versionsError} <button type="button" className="console-link" onClick={retryVersions}>重试</button>
              </p>}
              {generated && pinnedAgentId && !versionsError && (!versions || !selectedVersion) && (
                <p role="status">{!versions ? "正在加载版本…" : "所选版本不可用。"}</p>
              )}
              {!pinnedAgentId && <label>{generated ? "智能体" : "智能体框架"}
                <select value={selectedAgent?.id ?? ""} disabled={!agents?.length} onChange={(event) => setAgentId(event.currentTarget.value)}>
                  {!agents?.length ? <option value="">{agents === null && !agentsError ? "正在加载适配器…" : "暂无可用选项"}</option> : null}
                  {agents?.length && !selectedAgent ? <option value="" disabled>原选项已停用，请重新选择</option> : null}
                  {agents?.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
                </select>
              </label>}
              {!generated && <ProfileSelect state={profiles} purpose="benchmark" value={model} onChange={setModel} />}
              {selectedVersion && !requirements && !requirementError && <small>正在核对评分要求…</small>}
              {requirementError && <span role="alert">{requirementError}</span>}
              {requirements?.needs_judge && <ProfileSelect state={profiles} purpose="judge" value={judge}
                onChange={setJudge} excludeModel={requirements.generator_model} />}
              {requirements && !requirements.needs_judge && <small>全部用例按固定答案评分，无需裁判模型。</small>}
              {generated && requirements && <small>全量运行所选版本的 {requirements.samples} 条用例，预算由执行器管理。</small>}
              {!generated && capability && <ExperimentSettings capability={capability} />}
              <label className="extension-check">
                <input type="checkbox" checked={Boolean(extensions)}
                  onChange={(e) => setExtensions(e.target.checked ? { metrics: [] } : undefined)} />
                主实验完整结束后自动追加扩展评测
              </label>
              {extensions && <MetricPicker choice={extensions} onChange={setExtensions} />}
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
            <p className="muted">请在「系统设置 → 智能体适配器」添加并启用适配器。</p>
          ) : null}
        </div>
        {submitError || (!run && !confirmation && agentsError) ? (
          <p className="bench-run-error" role="alert">{submitError || agentsError}</p>
        ) : null}
        <div className="bench-run-actions">
          <button type="button" disabled={submitting} onClick={() => dialogRef.current?.close()}>关闭</button>
          {run && !busy && <button type="button" onClick={onCreate}>新建实验</button>}
          {confirmation && !uncertain && <button type="button" disabled={busy} onClick={() => {
            setConfirmation(undefined);
            setSubmitError("");
          }}>返回修改</button>}
          {(showRunForm || confirmation) && (
            <button type="submit" className="bench-run-start" disabled={busy || (!confirmation && !canRun)}>
              {confirmation ? submitting ? "正在提交…" : uncertain ? "重试提交" : "确认运行"
                : submitting ? "正在预览…" : "预览实验"}
            </button>
          )}
        </div>
      </form>
    </dialog>
  );
}
