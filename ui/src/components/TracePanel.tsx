import { useEffect, useRef, useState } from "react";
import { getTraceSpans } from "../api/spans";
import { catalogMetricGroups } from "../api/metrics";
import type { ExperimentRecord } from "../api/types";
import { SpanTree } from "./SpanTree";
import { pretty } from "../utils/format";
import { annotationScore, evaluationState, fmtMs, formatMetricValue, recordCost, recordTokenUsage, scoreComparison } from "../utils/eval";
import { getMetricDescription, getMetricLabel, metricRangeClass } from "../utils/metricDescriptions";
import { MetricTooltip } from "./MetricTooltip";

const RUN_STATUS_LABELS: Record<string, string> = {
  ok: "成功",
  success: "成功",
  error: "出错",
  failed: "失败",
  timeout: "超时",
  cancelled: "已取消",
  running: "运行中",
  pending: "等待运行",
};

function statusPill(status: string) {
  const s = String(status || "ok").toLowerCase();
  const cls = s === "error" || s === "failed" ? "bad" : s === "ok" || s === "success" ? "good" : "";
  return <span className={`pill status ${cls}`} data-status={s}>{RUN_STATUS_LABELS[s] ?? s}</span>;
}

const TRACE_METRIC_GROUPS = catalogMetricGroups();

function scoreForMetric(rec: ExperimentRecord, name: string): number | null {
  if (name === "total_token_usage") return recordTokenUsage(rec);
  if (name === "cost") return recordCost(rec);
  return annotationScore(rec, name);
}

function numericValue(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function ToolFallback({ out }: { out: Record<string, unknown> }) {
  const tools = Array.isArray(out.tool_calls) ? out.tool_calls : [];
  if (!tools.length) return <p className="muted">暂无执行轨迹</p>;
  return (
    <div className="timeline">
      {tools.map((t, i) => (
        <div key={i} className="tl-item">
          <div className="tl-name">{typeof t === "string" ? t : String((t as { name?: string }).name ?? pretty(t))}</div>
          <div className="tl-sub">第 {i + 1} 步</div>
        </div>
      ))}
    </div>
  );
}

function OriginalContent({ label, text }: { label: string; text: string }) {
  return (
    <details className="card sample-brief-card">
      <summary>{label}</summary>
      <p className="sample-copy">{text}</p>
    </details>
  );
}

function SampleCard({
  rec,
  index,
  total,
  open,
  onToggle,
}: {
  rec: ExperimentRecord;
  index: number;
  total: number;
  open: boolean;
  onToggle: () => void;
}) {
  const [spans, setSpans] = useState<null | Awaited<ReturnType<typeof getTraceSpans>>>(null);
  const [loading, setLoading] = useState(false);
  const [spanError, setSpanError] = useState<string | null>(null);
  const out = (rec.output ?? {}) as Record<string, unknown>;
  const input = (rec.input ?? {}) as Record<string, unknown>;
  const status = rec.error || out.error ? "error" : String(out.status ?? "未知");
  const instruction = String(input.instruction ?? input.question ?? pretty(input));
  const sourceRules = rec.metadata?.source_rules;
  const reference = rec.reference_output;
  const grade = out.grade_report;
  const gradingDetails = Array.isArray(sourceRules) && typeof reference?.grading_criteria === "string"
    ? [
        `预期回答 · ${String(reference.expected_answer ?? "")}`,
        `判分标准 · ${reference.grading_criteria}`,
        ...sourceRules.map((rule: { id: number; text: string }) => `依据 ${rule.id} · ${rule.text}`),
        grade && typeof grade === "object" && "explanation" in grade ? `判分结果 · ${String(grade.explanation)}` : "",
      ].filter(Boolean).join("\n")
    : null;
  const primary = rec.annotations?.find((a) => a.name === rec.primary_metric);
  const { embedded, saved: mainScore, correctness, conflicts } = scoreComparison(rec);
  const traceId = rec.trace_id;
  const projectName = rec.trace_project_name;
  const turnValue = scoreForMetric(rec, "turn_count") ?? numericValue(out.turns);
  const observation = out.tool_observation as { scope?: string; complete?: boolean } | undefined;
  const calls = [out.tool_calls, out.tool_call_records, out.tool_calls_full].find(
    (value): value is unknown[] => Array.isArray(value) && value.length > 0,
  );
  const recorded = [out.tool_calls, out.tool_call_records, out.tool_calls_full].some(Array.isArray);
  const rawToolCallCount = calls?.length ?? (recorded && observation?.complete ? 0 : null);
  const toolCallCount = scoreForMetric(rec, "tool_call_count") ?? rawToolCallCount;
  const activity = out.model_activity as { aggregate?: boolean; observed_starts?: number } | undefined;
  const nonNumeric = rec.annotations?.filter((item) => evaluationState(item) !== "numeric");
  const latencyDescription = [
    "- 此样本从开始到结束的执行时间。",
    "- 耗时越短越好。",
  ].join("\n");
  const [metricGroup, setMetricGroup] = useState("correct");
  const selectedMetricGroup = TRACE_METRIC_GROUPS.find((group) => group.id === metricGroup) ?? TRACE_METRIC_GROUPS[0];
  const visibleScores = selectedMetricGroup.metrics
    .map((name) => [name, scoreForMetric(rec, name)] as const)
    .filter((item): item is readonly [string, number] => item[1] != null);

  useEffect(() => {
    setSpans(null);
    setSpanError(null);
    setLoading(false);
  }, [traceId, projectName]);

  useEffect(() => {
    if (!open) return;
    if (!traceId || !projectName) return;
    if (spans !== null) return;
    let cancelled = false;
    setLoading(true);
    setSpanError(null);
    getTraceSpans(projectName, traceId)
      .then((next) => {
        if (!cancelled) setSpans(next);
      })
      .catch((err) => {
        if (!cancelled) {
          setSpans(null);
          setSpanError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, spans, traceId, projectName]);

  return (
    <div className={`scard-card${open ? " open" : ""}`} data-sample-index={index}>
      <div
        className="sc-head"
        onClick={onToggle}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onToggle();
          }
        }}
        role="button"
        tabIndex={0}
      >
        <span className="sc-twist">▸</span>
        <div className="sc-head-text" title={[rec.experiment_id, rec.example_id, rec.repetition_number].join(" / ")}>
          <div className="sc-title">
            运行 {index + 1} / {total} · 第 {rec.repetition_number} 次
          </div>
        </div>
        {statusPill(status)}
      </div>
      {open ? (
        <div className="sc-body">
          <div className="card run-overview">
            <div className="run-title">
              <div className="run-title-main">评估指标</div>
              {statusPill(status)}
            </div>
            <div className="run-stats">
              {mainScore != null ? (
                <div className="run-stat">
                  <div className="run-stat-k">
                    基准主评分{primary?.metadata?.passed != null && (primary.metadata.passed ? " · 通过" : " · 未通过")}
                  </div>
                  <div className="run-stat-v">{mainScore.toFixed(2)}</div>
                </div>
              ) : null}
              <div className="run-stat has-metric-tooltip">
                <div className="run-stat-k">耗时</div>
                <div className="run-stat-v">{rec.latency_ms != null ? fmtMs(rec.latency_ms) : "—"}</div>
                <MetricTooltip text={latencyDescription} />
              </div>
              <div className={`run-stat has-metric-tooltip ${metricRangeClass("turn_count", turnValue)}`}>
                <div className="run-stat-k">{activity?.aggregate ? "观测到的模型启动" : "对话轮数"}</div>
                <div className="run-stat-v">{String(activity?.aggregate ? activity.observed_starts : out.turns ?? "—")}</div>
                {!activity?.aggregate && <MetricTooltip text={getMetricDescription("turn_count", turnValue)} />}
              </div>
              <div className={`run-stat has-metric-tooltip ${metricRangeClass("tool_call_count", toolCallCount)}`}>
                <div className="run-stat-k">{observation?.complete ? "工具调用次数" : "已观测工具调用"}</div>
                <div className="run-stat-v">{toolCallCount ?? "—"}</div>
                <MetricTooltip text={getMetricDescription("tool_call_count", toolCallCount)} />
              </div>
            </div>
            {!rec.in_plan && <p className="muted">计划外运行 · 不参与实验摘要统计</p>}
            {rec.primary_metric && (
              <p className="muted">
                主评分器 {rec.primary_metric} · 版本 {rec.grading_version ?? primary?.metadata?.version ?? "未知"}
                {primary && rec.grading_version && String(primary.metadata?.version) !== String(rec.grading_version)
                  && ` · 保存版本 ${primary.metadata?.version ?? "未知"}，未计入主评分`}
              </p>
            )}
            {conflicts && (
              <p className="muted">评分差异 · grade_report {embedded ?? "—"} · 已保存主评分 {mainScore ?? "—"} · correctness {correctness ?? "—"}</p>
            )}
            {rec.primary_metric && !primary && grade != null && (
              <p className="muted">主评分尚未确认写入，原始判分报告已保留。</p>
            )}
            {observation?.scope === "outer" && (
              <p className="muted">仅观测到外层 RAG 请求。远端内部工具的调用情况未知。</p>
            )}
            {nonNumeric?.map((item) => (
              <p className="muted" key={item.name}>
                {getMetricLabel(item.name)} · {evaluationState(item) === "categorical"
                  ? item.label : item.error || item.metadata?.grader_error || item.explanation || "未评分"}
              </p>
            ))}
            <div className="run-metric-browser">
              <div className="run-metric-options" role="tablist" aria-label="指标分类">
                {TRACE_METRIC_GROUPS.map((group) => {
                  const count = group.metrics.filter((name) => scoreForMetric(rec, name) != null).length;
                  const active = group.id === selectedMetricGroup.id;
                  return (
                    <button
                      key={group.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      className={`run-metric-option ${active ? "active" : ""}`}
                      onClick={() => setMetricGroup(group.id)}
                    >
                      <span>{group.label}</span>
                      <strong>{count} 项</strong>
                    </button>
                  );
                })}
              </div>
              <div className="run-evals" role="tabpanel" aria-label={selectedMetricGroup.label}>
                {visibleScores.length ? (
                  visibleScores.map(([name, value]) => (
                    <div key={name} className={`eval-score has-metric-tooltip ${metricRangeClass(name, value)}`}>
                      <span className="eval-score-name">{getMetricLabel(name)}</span>
                      <span className="eval-score-value">{formatMetricValue(name, value)}</span>
                      <MetricTooltip text={getMetricDescription(name, value)} />
                    </div>
                  ))
                ) : (
                  <p className="muted run-metric-empty">该样本暂无{selectedMetricGroup.label}补评指标</p>
                )}
              </div>
            </div>
          </div>
          <div className="sample-brief">
            <OriginalContent label="任务原文" text={instruction} />
            <OriginalContent label="回答原文" text={String(out.final_answer ?? "—")} />
            {gradingDetails && <OriginalContent label="判分依据" text={gradingDetails} />}
            {grade != null && <OriginalContent label="原始判分报告" text={pretty(grade)} />}
            {Array.isArray(out.execution_events) && out.execution_events.length > 0 && (
              <OriginalContent label="执行事件" text={pretty(out.execution_events)} />
            )}
            {Array.isArray(out.tool_call_records) && out.tool_call_records.length > 0 && (
              <OriginalContent label="工具调用记录" text={pretty(out.tool_call_records)} />
            )}
          </div>
          <div className="card trace-card">
            <div className="run-title section-title">
              <div className="run-title-main">执行轨迹</div>
            </div>
            {loading ? <p className="muted">正在加载轨迹…</p> : null}
            {!loading && spanError ? <p className="muted">轨迹加载失败。{spanError}</p> : null}
            {!loading && spans && spans.length > 0 ? <SpanTree spans={spans} /> : null}
            {!loading && !spanError && spans && spans.length === 0 ? <ToolFallback out={out} /> : null}
            {!loading && !spanError && spans === null && !traceId ? (
              <p className="muted">此样本没有轨迹 ID</p>
            ) : null}
            {!loading && !spanError && spans === null && traceId && !projectName ? (
              <p className="muted">未找到此样本的轨迹记录</p>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

interface Props {
  records: ExperimentRecord[];
  emptyMessage?: string;
  activeSample: number;
  onActiveSampleChange: (index: number) => void;
}

export function TracePanel({
  records,
  emptyMessage,
  activeSample,
  onActiveSampleChange,
}: Props) {
  const vpRef = useRef<HTMLDivElement>(null);
  const scrollReportedSampleRef = useRef(activeSample);
  const [openIndex, setOpenIndex] = useState<number | null>(records.length ? activeSample : null);
  useEffect(() => {
    setOpenIndex(records.length ? 0 : null);
    scrollReportedSampleRef.current = 0;
    vpRef.current?.scrollTo({ top: 0 });
  }, [records]);

  useEffect(() => {
    const vp = vpRef.current;
    if (!vp) return;
    const onScroll = () => {
      const cards = [...vp.querySelectorAll<HTMLElement>(".scard-card")];
      if (!cards.length) return;
      const ref = vp.getBoundingClientRect().top + 100;
      let best = 0;
      let bd = Infinity;
      cards.forEach((c, i) => {
        const d = Math.abs(c.getBoundingClientRect().top - ref);
        if (d < bd) {
          bd = d;
          best = i;
        }
      });
      scrollReportedSampleRef.current = best;
      onActiveSampleChange(best);
    };
    vp.addEventListener("scroll", onScroll, { passive: true });
    return () => vp.removeEventListener("scroll", onScroll);
  }, [records.length, onActiveSampleChange]);

  useEffect(() => {
    const vp = vpRef.current;
    if (!vp) return;
    const card = vp.querySelectorAll<HTMLElement>(".scard-card")[activeSample];
    if (!card) return;
    if (scrollReportedSampleRef.current === activeSample) return;
    // Keep short content centered without forcing a scroll.
    if (vp.scrollHeight <= vp.clientHeight + 2) {
      vp.scrollTop = 0;
      return;
    }
    const top = card.offsetTop - 12;
    if (Math.abs(vp.scrollTop - top) > 40) {
      vp.scrollTo({ top, behavior: "smooth" });
    }
  }, [activeSample]);

  if (!records.length) {
    return (
      <article className="panel trace wide">
        <div className="pane-empty" id="trace-empty">
          <p className="muted">{emptyMessage ?? "← 请在「任务」中选择基准测试"}</p>
        </div>
      </article>
    );
  }

  return (
    <article className="panel trace wide">
      <div className="vpager" id="trace-vpager" ref={vpRef}>
        <div className="sstack">
          {records.map((rec, index) => (
            <SampleCard
              key={`${rec.experiment_id}:${rec.example_id}:${rec.repetition_number}`}
              rec={rec}
              index={index}
              total={records.length}
              open={openIndex === index}
              onToggle={() => setOpenIndex(openIndex === index ? null : index)}
            />
          ))}
        </div>
      </div>
    </article>
  );
}
