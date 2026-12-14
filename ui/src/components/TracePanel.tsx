import { useLayoutEffect, useRef, useState } from "react";
import type { RunRow } from "../utils/runs";
import { catalogMetricGroups } from "../api/metrics";
import type { ExperimentRecord } from "../api/types";
import { RunTrace } from "./SpanTree";
import { pretty } from "../utils/format";
import { annotationScore, evaluationState, fmtMs, formatMetricValue, recordCost, recordTokenUsage, scoreComparison } from "../utils/eval";
import { getMetricDescription, getMetricLabel, metricRangeClass } from "../utils/metricDescriptions";
import { MetricTooltip } from "./MetricTooltip";

function statusPill(status: RunRow["status"]) {
  return <span className={`pill status ${status.kind}`} data-status={status.code}>{status.label}</span>;
}

function toolEvidence(rec: ExperimentRecord) {
  const out = rec.output ?? {};
  const observation = out.tool_observation as { scope?: string; complete?: boolean } | undefined;
  const collections = [out.tool_call_records, out.tool_calls_full, out.tool_calls].filter(Array.isArray);
  const calls = collections.find((items) => items.length > 0);
  const outer = observation?.scope === "outer";
  const complete = !outer && observation?.complete === true && collections.length > 0;
  const evaluated = annotationScore(rec, "tool_call_count");
  const observed = calls?.length ?? (evaluated != null && evaluated > 0 ? evaluated : null);
  const count = complete ? calls?.length ?? 0 : observed;
  const label = outer ? "仅外层工具调用" : complete ? "工具调用次数 · 完整观测"
    : observed != null ? "已观测工具调用 · 部分" : "工具调用 · 缺少记录";
  return { count, label, calls, outer };
}

const TRACE_METRIC_GROUPS = catalogMetricGroups();

function scoreForMetric(rec: ExperimentRecord, name: string): number | null {
  if (name === "total_token_usage") return recordTokenUsage(rec);
  if (name === "cost") return recordCost(rec);
  if (name === "tool_call_count") return toolEvidence(rec).count;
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

function ToolTimeline({ tools }: { tools: unknown[] }) {
  return (
    <div className="timeline">
      {tools.map((t, i) => (
        <div key={i} className="tl-item">
          <div className="tl-name">{typeof t === "string" ? t : String((t as { name?: string })?.name ?? pretty(t))}</div>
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
  row,
  selected,
  index,
  total,
  open,
  onToggle,
}: {
  row: RunRow;
  selected: boolean;
  index: number;
  total: number;
  open: boolean;
  onToggle: () => void;
}) {
  const { record: rec, status } = row;
  const out = (rec.output ?? {}) as Record<string, unknown>;
  const input = (rec.input ?? {}) as Record<string, unknown>;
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
  const turnValue = scoreForMetric(rec, "turn_count") ?? numericValue(out.turns);
  const tools = toolEvidence(rec);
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

  return (
    <div className={`scard-card${open ? " open" : ""}`} aria-current={selected || undefined}>
      <div
        className="sc-head"
        aria-expanded={open}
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
            运行 {index + 1} / {total} · {row.label} · 第 {rec.repetition_number} 次
          </div>
        </div>
        <span className="run-score">主评分 {mainScore?.toFixed(2) ?? "—"}</span>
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
              <div className={`run-stat has-metric-tooltip ${metricRangeClass("tool_call_count", tools.count)}`}>
                <div className="run-stat-k">{tools.label}</div>
                <div className="run-stat-v">{tools.count ?? "—"}</div>
                <MetricTooltip text={getMetricDescription("tool_call_count", tools.count)} />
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
            <p className="muted run-reason">评分原因 · {row.reason}</p>
            {tools.outer && (
              <p className="muted">仅观测到外层调用。远端内部工具的调用情况未知。</p>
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
            <RunTrace key={JSON.stringify([rec.trace_id, rec.trace_project_name])}
              traceId={rec.trace_id} project={rec.trace_project_name} />
            {tools.calls && (
              <details><summary>运行输出中的工具调用</summary><ToolTimeline tools={tools.calls} /></details>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

interface Props {
  rows: RunRow[];
  selected: RunRow | null;
  onSelect: (row: RunRow, replace?: boolean) => void;
}

export function TracePanel({ rows, selected, onSelect }: Props) {
  const vpRef = useRef<HTMLDivElement>(null);
  const stackRef = useRef<HTMLDivElement>(null);
  const [openKey, setOpenKey] = useState(selected?.key);
  const scrollSelection = useRef<string | null>(null);
  const positionedAt = useRef<number | null>(null);

  useLayoutEffect(() => {
    const vp = vpRef.current;
    if (!vp) return;
    const card = stackRef.current?.querySelector<HTMLElement>('[aria-current="true"]');
    if (card && selected && selected.key === openKey && scrollSelection.current !== selected.key) {
      vp.scrollTop += card.getBoundingClientRect().top - vp.getBoundingClientRect().top - 12;
    }
    // Collapsing the last card can also clamp scrollTop and dispatch a scroll event.
    positionedAt.current = vp.scrollTop;
  }, [rows, selected, openKey]);

  useLayoutEffect(() => {
    // Scroll selection changes the link without resizing the card being read.
    if (scrollSelection.current !== selected?.key) setOpenKey(selected?.key);
    scrollSelection.current = null;
  }, [selected, rows]);

  function trackScroll() {
    const vp = vpRef.current;
    const cards = stackRef.current?.children;
    if (!vp || !cards?.length || !selected || positionedAt.current === vp.scrollTop) return;
    positionedAt.current = null;
    // Find the card containing the reading line, including long expanded traces.
    const line = vp.getBoundingClientRect().top + 40;
    let start = 0;
    let end = cards.length;
    while (start + 1 < end) {
      const mid = Math.floor((start + end) / 2);
      if (cards[mid].getBoundingClientRect().top <= line) start = mid;
      else end = mid;
    }
    const next = rows[start];
    if (next !== selected) {
      scrollSelection.current = next.key;
      onSelect(next, true);
    }
  }

  return (
    <article className="panel trace wide">
      {rows.length ? (
        <div className="vpager" id="trace-vpager" ref={vpRef} onScroll={trackScroll}>
          <div className="sstack" ref={stackRef}>
            {rows.map((row, index) => (
              <SampleCard
                key={row.key}
                row={row}
                index={index}
                total={rows.length}
                selected={row === selected}
                open={openKey === row.key}
                onToggle={() => {
                  if (row !== selected) onSelect(row);
                  else setOpenKey(openKey === row.key ? undefined : row.key);
                }}
              />
            ))}
          </div>
        </div>
      ) : (
        <div className="pane-empty" id="trace-empty">没有符合筛选条件的运行。</div>
      )}
    </article>
  );
}
