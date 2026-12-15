import { useEffect, useState } from "react";
import { getTraceSpans } from "../api/spans";
import type { SpanNode } from "../api/types";
import { SpanTree } from "./SpanTree";

export function RunTrace({ traceId, project }: { traceId: string | null; project: string | null }) {
  const [spans, setSpans] = useState<SpanNode[] | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!traceId || !project) return;
    const controller = new AbortController();
    getTraceSpans(project, traceId, controller.signal).then(
      (result) => { if (!controller.signal.aborted) setSpans(result); },
      (reason) => { if (!controller.signal.aborted) setError(String(reason)); },
    );
    return () => controller.abort();
  }, [project, traceId, attempt]);

  if (!traceId) return <p className="muted">此运行缺少轨迹 ID，无法查询轨迹。</p>;
  if (!project) return <p className="muted">已有轨迹 ID，未找到对应项目的轨迹记录。</p>;
  if (error) return (
    <p role="alert" className="muted">轨迹请求失败。{error}{" "}
      <button type="button" className="console-link" onClick={() => {
        setError("");
        setAttempt((n) => n + 1);
      }}>重试</button>
    </p>
  );
  if (!spans) return <p className="muted" role="status">正在加载轨迹…</p>;
  if (!spans.length) return <p className="muted">已查询轨迹，未找到轨迹节点。</p>;
  return <SpanTree spans={spans} />;
}
