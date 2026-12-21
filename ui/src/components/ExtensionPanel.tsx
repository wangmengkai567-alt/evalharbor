import { useEffect, useRef, useState } from "react";
import {
  latest, previewEvaluation, startEvaluation, type AutoEvaluation,
  type EvaluationJob, type EvaluationPreview, type EvaluationRequest,
} from "../api/evaluations";
import type { ExperimentRecord } from "../api/types";
import { evaluationState, formatMetricValue, RAG_METRICS } from "../utils/eval";
import { getMetricLabel } from "../utils/metricDescriptions";
import { MetricPicker, MetricScope } from "./MetricPicker";

interface Props {
  experimentId: string;
  automatic?: AutoEvaluation;
  refresh: () => void;
}

export function ExtensionPanel({ experimentId, automatic, refresh }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [job, setJob] = useState<EvaluationJob | null>(null);
  const [choice, setChoice] = useState<EvaluationRequest>({ metrics: [], force: false });
  const [preview, setPreview] = useState<EvaluationPreview>();
  const [partial, setPartial] = useState(false);
  const [overwrite, setOverwrite] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [checking, setChecking] = useState(0);
  const pending = job?.status === "running" || job?.status === "cancelling";
  const progress = job?.progress;
  const receipt = progress?.preview;

  useEffect(() => {
    const controller = new AbortController();
    let timer: number;
    let attempts = 0;
    async function read() {
      try {
        const entry = await latest(experimentId, controller.signal);
        if (controller.signal.aborted) return;
        setLoadError("");
        setJob(entry);
        if (entry?.status === "running" || entry?.status === "cancelling" || (!entry && automatic && attempts++ < 6)) {
          timer = window.setTimeout(read, 2000);
        } else if (entry) refresh();
      } catch (e) {
        if (!controller.signal.aborted) setLoadError((e as Error).message);
      }
    }
    void read();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [experimentId, checking, Boolean(automatic), refresh]);

  function open(retry: boolean) {
    setError("");
    setPreview(undefined);
    setChoice(retry && job
      ? { ...job.selection, metrics: [...new Set(job.progress.errors.map((x) => x.name))], retry_of: job.id }
      : { metrics: automatic?.selection.metrics ?? [], judge_profile: automatic?.selection.judge_profile, force: false });
    dialog.current?.showModal();
  }

  async function submit() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (!preview) {
        const next = await previewEvaluation(experimentId, choice);
        setPreview(next);
        setPartial(false);
        setOverwrite(false);
        dialog.current?.scrollTo(0, 0);
      } else {
        const entry = await startEvaluation(experimentId, {
          ...choice, preview_id: preview.preview_id, confirm_partial: partial, confirm_overwrite: overwrite,
        });
        setJob(entry);
        setChecking((n) => n + 1);
        dialog.current?.close();
      }
    } catch (e) {
      setError((e as Error).message);
      setPreview(undefined);
      setChecking((n) => n + 1);
    } finally {
      setBusy(false);
    }
  }

  return <>
    <button className="console-primary" disabled={pending} onClick={() => open(false)}>
      {pending ? "扩展评测中" : "选择扩展指标"}
    </button>
    {loadError && <span role="alert">{loadError} <button className="console-link" onClick={() => setChecking(checking + 1)}>重试</button></span>}
    {job && progress && <details className="extension-receipt">
      <summary>{job.status === "cancelled" ? "已取消" : job.status === "cancelling" ? "取消中" :
        job.status === "interrupted" ? "已中断" : job.status === "error" ? "评测异常" : pending ? "评测进度" : "评测结果"}
        {" · "}写入 {progress.written} / {receipt?.planned ?? "—"} · 跳过 {progress.skipped} · 失败 {progress.failed}</summary>
      <div>
        <strong>{job.message}</strong>
        <p>任务 {job.id}</p>
        <p>计划 {receipt?.planned ?? "—"} · 已写入 {progress.written} · 跳过 {progress.skipped}（含未评分 {progress.unscored}）· 失败 {progress.failed}</p>
        {job.status === "error" && !job.selection.primary && <button className="console-secondary" onClick={() => open(Boolean(progress.failed))}>
          {progress.failed ? "仅重试失败项" : "重新选择指标"}
        </button>}
        {[...progress.errors, ...progress.notes].map((issue) => <p key={issue.run + issue.name}>
          运行 #{issue.run} · 第 {issue.repetition} 次 · {getMetricLabel(issue.name)} · {issue.reason}
        </p>)}
        {job.selection.primary ? <p>只补主评分 · {receipt?.primary}，可在实验管理查看任务。</p> : receipt && <MetricScope info={receipt} />}
      </div>
    </details>}
    <dialog className="bench-run-dialog experiment-dialog extension-dialog" ref={dialog}
      aria-label="扩展评测" onCancel={(event) => { if (busy) event.preventDefault(); }}>
      <h2>{preview ? "确认评测范围" : choice.retry_of ? "仅重试失败项" : "选择扩展指标"}</h2>
      {!preview ? <>
        <p>使用当前实验已记录的运行，保留主评分。默认跳过已有的有效结果。</p>
        {choice.retry_of && <p>仅处理上次失败的运行与指标，共 {progress?.failed} 项。</p>}
        <fieldset disabled={busy}>
          <MetricPicker choice={choice} locked={Boolean(choice.retry_of)}
            onChange={(value) => setChoice({ ...choice, ...value })} />
          {!choice.retry_of && <label className="extension-check">
            <input type="checkbox" checked={choice.force} onChange={(e) => setChoice({ ...choice, force: e.target.checked })} />
            强制重算所选扩展指标
          </label>}
        </fieldset>
      </> : <>
        <p>已记录 {preview.runs} / {preview.expected} 次 · 计划 {preview.planned} 项 · 跳过 {preview.skipped} 项
          {" · "}主评分 {preview.primary ?? "未声明"} 保持不变</p>
        <MetricScope info={preview} />
        {preview.needs_judge && !preview.judge && <p role="alert">请返回选择裁判模型。</p>}
        {preview.partial && <label className="extension-check">
          <input type="checkbox" checked={partial} onChange={(e) => setPartial(e.target.checked)} />
          主实验未完整完成，确认只评已记录的 {preview.runs} 次运行
        </label>}
        {choice.force && <label className="extension-check">
          <input type="checkbox" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} />
          确认重算以上范围，成功后最多覆盖 {preview.overwrite} 条扩展结果
        </label>}
      </>}
      {error && <p className="bench-run-error" role="alert">{error}</p>}
      <div className="bench-run-actions">
        <button disabled={busy} onClick={() => dialog.current?.close()}>关闭</button>
        {preview && <button disabled={busy} onClick={() => setPreview(undefined)}>返回修改</button>}
        <button className="bench-run-start" onClick={() => void submit()} disabled={busy || pending || !choice.metrics.length ||
          Boolean(preview && ((preview.needs_judge && !preview.judge) || (preview.partial && !partial) || (choice.force && !overwrite)))}>
          {busy ? "处理中…" : preview ? "开始评测" : "预览评测"}
        </button>
      </div>
    </dialog>
  </>;
}

export function ExtensionResults({ records }: { records: ExperimentRecord[] }) {
  const [expanded, setExpanded] = useState(false);
  const rows = records.flatMap((record) => (record.annotations ?? [])
    .filter((a) => a.name !== record.primary_metric).map((a) => ({ record, a })));
  if (!rows.length) return null;
  return <details className="card extension-results" onToggle={(event) => setExpanded(event.currentTarget.open)}>
    <summary>扩展指标明细 · {rows.length} 条</summary>
    {expanded && rows.map(({ record, a }) => {
      const state = evaluationState(a);
      const value = state === "numeric" ? (RAG_METRICS.includes(a.name) ? formatMetricValue(a.name, a.score) : String(a.score))
        : state === "categorical" ? "分类 · " + a.label
        : state === "error" ? "错误" : state === "invalid" ? "不可用" : "未评分";
      return <div key={[record.example_id, record.repetition_number, a.name].join("/")}>
        <small>{record.example_id} · 第 {record.repetition_number} 次</small>
        <span>{getMetricLabel(a.name)}</span><strong>{value}</strong>
        <small>{a.error || a.explanation}</small>
      </div>;
    })}
  </details>;
}
