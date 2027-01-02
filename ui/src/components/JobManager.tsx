import { useEffect, useRef, useState } from "react";
import { isBenchmarkRunActive, outcomeLabels, type RunSnapshot } from "../api/benchmarkRuns";
import { datasetVersionLabel } from "../api/generatedDatasets";
import {
  actions, cancelJob, getJob, listJobs, previewRetry, retryJob, statusLabels,
  type Changes, type Job, type JobPage, type Mode, type RetryPreview,
} from "../api/jobs";
import { getMetricLabel } from "../utils/metricDescriptions";
import { budgets, RunParameters } from "./ExperimentSettings";
import { ConsoleIcon } from "./ConsoleIcon";
import { MetricScope } from "./MetricPicker";
import "../styles/jobs.css";

interface Props {
  datasetName: (id: string) => string;
  onView: (id: string, panel: 1 | 2) => void;
  onRefresh: () => void;
  versionError: (id: string) => string | undefined;
}

function title(job: Job) {
  if (job.kind === "evaluation") return job.primary_only ? "补主评分" : "扩展评测";
  return job.snapshot?.operation === "failed" ? "局部重试" : job.parent_id ? "重新运行" : "实验执行";
}

function processedCount({ progress }: Job): number | undefined {
  return progress ? progress.written + progress.failed + progress.skipped : undefined;
}

function progress(job: Job) {
  const processed = processedCount(job);
  const s = job.summary;
  if (processed != null) return "已处理 " + processed + (job.planned ? " / " + job.planned : "");
  if (!s) return job.status === "running" ? "准备实验" : "尚无运行统计";
  return "已记录 " + s.recorded + (s.planned ? " / " + s.planned : "") + " · 主评分 " + s.valid;
}

function JobProgress({ job }: { job: Job }) {
  const processed = processedCount(job) ?? job.summary?.recorded;
  const planned = job.progress ? job.planned : job.summary?.planned;
  const share = processed != null && planned != null && planned > 0 ? 100 * Math.min(processed, planned) / planned : null;
  return (
    <span className="job-row-progress">
      <span>{progress(job)}</span>
      {share != null && <span className="console-meter" aria-hidden="true"><i style={{ width: share + "%" }} /></span>}
      {job.integrity && <small>{outcomeLabels[job.integrity]}</small>}
    </span>
  );
}

function ChangesList({ config }: { config: RunSnapshot }) {
  return <>
    {Object.entries(config.changes ?? {}).map(([key, values]) =>
      <p key={key}>{budgets.find((item) => item.key === key)?.label ?? "项目名"}　{values.join(" → ")}</p>)}
    {config.sample_task_ids && <div className="job-samples">
      {config.source_version && <strong>来源 · {datasetVersionLabel(config.source_version)} </strong>}
      {config.sample_task_ids.length} 个样本
      {config.sample_task_ids.map((id) => <code key={id}>{id}</code>)}
    </div>}
  </>;
}

function Confirmation({ preview }: { preview: RetryPreview }) {
  const { snapshot, grading } = preview;
  return <>
    <h3>确认范围 · {actions[preview.mode]}</h3>
    {snapshot && <>
      <p>将创建新实验并调用被测智能体，共 {snapshot.selected_n} 个样本。智能体调用和评分可能产生费用，原实验保留。</p>
      <ChangesList config={snapshot} />
      <RunParameters data={snapshot} />
      {snapshot.extensions && <MetricScope info={snapshot.extensions} limit={snapshot.extensions.run_limit} />}
    </>}
    {grading && <>
      <p>仅使用原实验记录，不调用被测智能体。计划 {grading.planned} 项，跳过 {grading.skipped} 项。</p>
      {preview.mode === "grade" ? <>
        <p>补主评分 · {grading.primary}，仅处理执行成功且缺少有效主评分的运行。</p>
        <p>{grading.judge ? "可能调用裁判并产生费用 · " + grading.judge.model : "复用有效评分报告或使用原代码评分器，无模型调用。"}</p>
      </> : <>
        <MetricScope info={grading} />
        {grading.partial && <p>原实验部分完成，本次仅评已记录的 {grading.runs} 次运行。</p>}
        {grading.overwrite > 0 && <p>确认成功后最多替换 {grading.overwrite} 条扩展结果。</p>}
      </>}
    </>}
  </>;
}

function JobDetails({ id, datasetName, versionError, onView, onRefresh, open, close }: Props & {
  id: string; open: (id: string) => void; close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [job, setJob] = useState<Job>();
  const [preview, setPreview] = useState<RetryPreview>();
  const [changes, setChanges] = useState<Changes>({});
  const [busy, setBusy] = useState(false);
  const [readError, setReadError] = useState("");
  const [error, setError] = useState("");
  const [cancel, setCancel] = useState(false);
  const [editing, setEditing] = useState(false);
  const [update, setUpdate] = useState(0);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    let timer: number;
    async function load() {
      try {
        const current = await getJob(id, controller.signal);
        if (controller.signal.aborted) return;
        setJob(current);
        setReadError("");
        if (isBenchmarkRunActive(current)) timer = window.setTimeout(load, 1500);
        else onRefresh();
      } catch (e) {
        if (!controller.signal.aborted) setReadError((e as Error).message);
      }
    }
    void load();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [id, update, onRefresh]);

  async function act(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await work();
      ref.current?.scrollTo(0, 0);
    } catch (e) {
      setError((e as Error).message);
      setPreview(undefined);
    } finally { setBusy(false); }
  }

  function prepare(mode: Mode, values: Changes = {}) {
    setChanges(values);
    void act(async () => setPreview(await previewRetry(id, mode, values)));
  }

  const s = job?.summary;
  const p = job?.progress;
  const mismatch = job && (job.version_id && job.actual_version_id && job.version_id !== job.actual_version_id
    ? "提交版本与实际运行版本不符。" : job.experiment_id && versionError(job.experiment_id));
  const details = job && <>
    <p className="bench-run-name">{datasetName(job.dataset)} · {job.agent}</p>
    {preview ? <Confirmation preview={preview} /> : <>
      <div className="job-meta">
        <span>任务 {job.id}</span>
        <span>{new Date(job.created_at).toLocaleString("zh-CN")}</span>
        {job.parent_id && <button className="console-link" disabled={busy} onClick={() => open(job.parent_id!)}>来源任务 {job.parent_id}</button>}
      </div>
      <p role="status">{job.message}</p>
      {s && <div className="job-counts">
        <strong>实验完整性 · {job.integrity && outcomeLabels[job.integrity]}</strong>
        <span>记录 {s.recorded}{s.planned ? " / " + s.planned : ""}　成功 {s.succeeded}　失败 {s.failed}　缺失 {s.missing}　未知 {s.unknown}</span>
        <span>主评分 {s.metric} · 有效 {s.valid}{s.planned ? " / " + s.planned : ""}　已保存 {s.persisted}</span>
      </div>}
      {p && <div className="job-counts">
        <strong>{title(job)} · {progress(job)}</strong>
        <span>写入 {p.written}　跳过 {p.skipped}（未评分 {p.unscored}）　失败 {p.failed}</span>
        <span>{job.metrics?.map(getMetricLabel).join("、")}</span>
        {job.issues?.map((issue) => <small key={issue.run + issue.name}>
          运行 #{issue.run} · {getMetricLabel(issue.name)} · {issue.reason}
        </small>)}
      </div>}
      {job.version_id && <p>提交 <span className="numeric">{datasetVersionLabel(job.version_id)}</span></p>}
      {job.actual_version_id && <p>实际运行 <span className="numeric">{datasetVersionLabel(job.actual_version_id)}</span></p>}
      {job.snapshot && <details><summary>运行参数与变更</summary>
        <ChangesList config={job.snapshot} /><RunParameters data={job.snapshot} />
      </details>}
      {mismatch ? <p role="alert" className="bench-run-error">{mismatch}</p> : job.experiment_id && <div className="job-buttons">
        <button disabled={busy} onClick={() => onView(job.experiment_id!, 2)}>查看评估与补评</button>
        <button disabled={busy} onClick={() => onView(job.experiment_id!, 1)}>查看轨迹</button>
      </div>}
      {isBenchmarkRunActive(job) ? job.status !== "cancelling" && <>
        {cancel && <p>停止派发新工作并回收资源，已保存的结果会保留。已发出的请求仍可能计费。</p>}
        <button className="job-stop" disabled={busy} onClick={() => cancel ? void act(async () => {
          setJob(await cancelJob(job.id));
          setUpdate((i) => i + 1);
          setCancel(false);
        }) : setCancel(true)}>{cancel ? "确认取消" : "取消任务"}</button>
      </> : editing ? <form onSubmit={(event) => {
        event.preventDefault();
        const values: Changes = {};
        new FormData(event.currentTarget).forEach((value, key) => {
          if (value) values[key] = key === "project_name" ? String(value) : Number(value);
        });
        prepare("rerun", values);
      }}>
        <fieldset disabled={busy}>
          <label>项目名<input name="project_name" maxLength={200} required defaultValue={job.snapshot?.project_name} /></label>
          <div className="experiment-fields">{budgets.map(({ key, label, decimal }) =>
            <label key={key}>{label}<input type="number" name={key} step={decimal ? "any" : 1}
              min={decimal ? 0 : 1} defaultValue={job.snapshot?.[key]} /></label>)}</div>
          <button type="submit">预览重新运行</button>
        </fieldset>
      </form> : <div className="job-buttons">
        {p ? <button disabled={busy} onClick={() => prepare(job.primary_only ? "grade" : "extension")}>
          {job.primary_only ? "只补主评分" : p.failed ? "仅重试失败项" : "只补扩展评分"}
        </button> : <>
          <button disabled={busy} onClick={() => prepare("failed")}>重试失败项</button>
          <button disabled={busy} onClick={() => prepare("grade")}>只补主评分</button>
          <button disabled={busy} onClick={() => job.version_id ? prepare("rerun") : setEditing(true)}>重新运行</button>
        </>}
      </div>}
    </>}
  </>;

  return <dialog className="bench-run-dialog experiment-dialog job-dialog" ref={ref}
    aria-label="任务详情" onCancel={(e) => { if (busy) e.preventDefault(); else close(); }}>
    <h2>{job ? `${title(job)} · ${statusLabels[job.status]}` : "任务详情"}</h2>
    {readError ? <p role="alert" className="bench-run-error">
      无法读取任务详情。{readError} <button type="button" className="console-link" disabled={busy} onClick={() => {
        setReadError("");
        setUpdate((value) => value + 1);
      }}>重试</button>
    </p> : !job && <p role="status">读取任务详情中…</p>}
    {details}
    {error && <p role="alert" className="bench-run-error">{error}</p>}
    <div className="bench-run-actions">
      <button disabled={busy} onClick={close}>关闭</button>
      {(preview || editing || cancel) && <button disabled={busy} onClick={() => {
        if (!preview) setEditing(false);
        setPreview(undefined); setCancel(false); setError("");
      }}>返回</button>}
      {preview && <button className="bench-run-start" disabled={busy} onClick={() =>
        void act(async () => open((await retryJob(id, preview, changes)).id))}>确认{actions[preview.mode]}</button>}
    </div>
  </dialog>;
}

export function JobManager(props: Props & { jobId: string | null; select: (id?: string) => void }) {
  const [kind, setKind] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<JobPage>();
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let timer: number;
    setError("");
    async function load() {
      try {
        const value = await listJobs(page, kind, status, controller.signal);
        if (controller.signal.aborted) return;
        if (page > 1 && !value.jobs.length) setPage(page - 1);
        setData(value);
        setError("");
      } catch (e) {
        if (controller.signal.aborted) return;
        setData(undefined);
        setError((e as Error).message);
      } finally {
        if (!controller.signal.aborted) timer = window.setTimeout(load, 3000);
      }
    }
    void load();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [page, kind, status, props.jobId, refresh]);

  const filtered = Boolean(kind || status);

  function applyFilters(nextKind: string, nextStatus: string) {
    setData(undefined);
    setKind(nextKind);
    setStatus(nextStatus);
    setPage(1);
  }

  return <section className="panel benchmark-run-list job-manager" aria-labelledby="job-manager-title">
    <header>
      <h2 id="job-manager-title">实验与评测任务</h2>
      <select aria-label="任务类型" value={kind} onChange={(e) => applyFilters(e.target.value, status)}>
        <option value="">全部类型</option><option value="experiment">实验执行</option><option value="evaluation">评分任务</option>
      </select>
      <select aria-label="任务状态" value={status} onChange={(e) => applyFilters(kind, e.target.value)}>
        <option value="">全部状态</option>
        {Object.entries(statusLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
    </header>
    {error ? <p className="console-alert" role="alert">
      {error} <button type="button" className="console-link" onClick={() => setRefresh((value) => value + 1)}>重试</button>
    </p> : !data ? <p role="status">读取任务中…</p> : <>
      {!data.jobs.length && <p role="status">
        {filtered ? "没有符合筛选条件的任务。" : "暂无实验与评测任务。"}
        {filtered && <button type="button" className="console-link" onClick={() => applyFilters("", "")}>清除筛选</button>}
      </p>}
      {data.jobs.length > 0 && <div className="job-table-heading" aria-hidden="true">
        <span>类型</span><span>任务</span><span>进度</span><span>创建时间</span><span>状态</span>
      </div>}
      {data.jobs.map((job) => <button key={job.id} type="button" className="job-row" onClick={() => props.select(job.id)}>
        <span>{title(job)}</span>
        <strong>{props.datasetName(job.dataset)}<small>{job.agent} · {job.id.slice(0, 8)}</small></strong>
        <JobProgress job={job} />
        <time>{new Date(job.created_at).toLocaleString("zh-CN")}</time>
        <span className="job-row-status"><span data-status={job.status}>{statusLabels[job.status]}</span><ConsoleIcon name="arrow" size={15} /></span>
      </button>)}
      {data.total > 0 && <footer>
        <small>共 {data.total} 项 · 第 {page} 页</small>
        <button className="console-link" disabled={page === 1} onClick={() => setPage(page - 1)}>上一页</button>
        <button className="console-link" disabled={data.total <= page * 6} onClick={() => setPage(page + 1)}>下一页</button>
      </footer>}
    </>}
    {props.jobId && <JobDetails {...props} key={props.jobId} id={props.jobId} open={props.select} close={() => props.select()} />}
  </section>;
}
