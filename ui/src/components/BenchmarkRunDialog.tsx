import { useEffect, useRef, useState } from "react";
import { getBenchmarkRun, startBenchmarkRun, type ExperimentJob } from "../api/benchmarkRuns";

interface Props {
  open: boolean;
  benchmarkName: string;
  experimentCount: number;
  onClose: () => void;
  onComplete: (experimentId: string) => void;
  onViewResult: (experimentId?: string) => void;
}

export function BenchmarkRunDialog({ open, benchmarkName, experimentCount, onClose, onComplete, onViewResult }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [submitting, setSubmitting] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);
  const [job, setJob] = useState<ExperimentJob | null>(null);
  const [submitError, setSubmitError] = useState("");
  const [pollError, setPollError] = useState("");
  const [pollAttempt, setPollAttempt] = useState(0);
  const busy = submitting || job?.status === "pending" || job?.status === "running";

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  useEffect(() => {
    if (!jobId) return;
    const controller = new AbortController();
    let timer: number | undefined;

    async function poll(id: string) {
      try {
        const current = await getBenchmarkRun(id, controller.signal);
        if (controller.signal.aborted) return;
        setJob(current);
        if (current.status === "done") onComplete(current.experiment_id);
        else if (current.status !== "error") timer = window.setTimeout(() => void poll(id), 1500);
      } catch (error) {
        if (!controller.signal.aborted) setPollError(`查询实验状态失败。${error instanceof Error ? error.message : String(error)}`);
      }
    }

    void poll(jobId);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [jobId, onComplete, pollAttempt]);

  async function start() {
    setSubmitting(true);
    setSubmitError("");
    setPollError("");
    setJobId(null);
    try {
      const submitted = await startBenchmarkRun();
      setJob({ status: "pending" });
      setJobId(submitted.job_id);
    } catch (error) {
      setSubmitError(`提交实验失败。${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setSubmitting(false);
    }
  }

  function close() {
    if (job?.status === "error" || job?.status === "done") {
      setJobId(null);
      setJob(null);
    }
    setSubmitError("");
    onClose();
  }

  const status = submitting ? "正在提交实验…" : {
    pending: "实验已提交，正在排队…",
    running: "正在运行实验…",
    done: "实验已完成，正在打开评估…",
    error: "",
  }[job?.status ?? "error"];

  return (
    <dialog ref={dialogRef} className="bench-run-dialog" aria-labelledby="bench-run-title" onClose={close}>
      <h2 id="bench-run-title">新建实验</h2>
      <p className="bench-run-name">{benchmarkName}</p>
      <p className="muted">{experimentCount ? `已有 ${experimentCount} 次实验` : "暂无实验"}</p>
      <dl className="bench-run-setup">
        <div><dt>智能体框架</dt><dd>轻量智能体框架（Agno）</dd></div>
        <div><dt>样本数</dt><dd>1 道题</dd></div>
      </dl>
      {status ? <p role="status">{status}</p> : null}
      {submitError || pollError || job?.status === "error" ? (
        <p className="bench-run-error" role="alert">
          {submitError || pollError || (job?.status === "error" ? job.message : "")}
        </p>
      ) : null}
      <div className="bench-run-actions">
        <button type="button" onClick={() => dialogRef.current?.close()}>关闭</button>
        {job?.status === "error" && job.experiment_id ? (
          <button type="button" onClick={() => onViewResult(job.experiment_id)}>查看失败轨迹</button>
        ) : experimentCount ? (
          <button type="button" onClick={() => onViewResult()}>查看最近实验</button>
        ) : null}
        {pollError ? (
          <button type="button" onClick={() => { setPollError(""); setPollAttempt((value) => value + 1); }}>重新查询</button>
        ) : null}
        <button type="button" className="bench-run-start" disabled={busy || job?.status === "done"} onClick={() => void start()}>
          开始实验
        </button>
      </div>
    </dialog>
  );
}
