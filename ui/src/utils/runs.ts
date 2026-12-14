import type { ExperimentRecord } from "../api/types";
import type { RunFilter, RunQuery, RunTarget } from "../navigation";
import { benchmarkGradeScore, evaluationState } from "./eval";

const failures = new Map([
  ["error", "出错"], ["failed", "失败"], ["timeout", "超时"],
  ["max_turns", "达到轮次上限"], ["cancelled", "已取消"],
]);

export function runTarget(record: ExperimentRecord): RunTarget {
  return { exampleId: record.example_id, repetition: String(record.repetition_number) };
}

export function matchesTarget(record: ExperimentRecord, target: RunTarget): boolean {
  return record.example_id === target.exampleId && String(record.repetition_number) === target.repetition;
}

function execution(record: ExperimentRecord) {
  const status = String(record.output?.status ?? "");
  const error = record.error || record.output?.error;
  const failed = Boolean(error) || failures.has(status);
  const label = failed ? failures.get(status) ?? "执行失败"
    : status === "ok" ? "成功" : status === "running" ? "运行中" : status === "pending" ? "等待运行" : "状态未知";
  return { code: status, label, failed, kind: failed ? "err" : status === "ok" ? "ok" : "" };
}

function gradingReason(record: ExperimentRecord): string {
  if (!record.primary_metric) return "未指定主评分器";
  const saved = record.annotations?.find((a) => a.name === record.primary_metric);
  if (!saved) return record.output?.grade_report ? "仅有内嵌报告，主评分未保存" : "主评分未保存";
  const error = saved.error || saved.metadata?.grader_error;
  if (error) return error;
  if (record.grading_version && String(saved.metadata?.version) !== String(record.grading_version)) {
    return `评分版本不符 · 记录为 ${saved.metadata?.version ?? "未知"}`;
  }
  if (evaluationState(saved) === "invalid") return "评分数值无效";
  if (saved.explanation) return saved.explanation;
  if (saved.label) return saved.label;
  if (saved.metadata?.passed != null) return saved.metadata.passed ? "判分通过" : "判分未通过";
  return saved.score == null ? "未评分" : "未提供评分原因";
}

export function describeRun(record: ExperimentRecord) {
  return {
    record,
    key: JSON.stringify([record.experiment_id, record.example_id, record.repetition_number]),
    label: String(record.metadata?.task_id ?? record.example_id),
    score: benchmarkGradeScore(record),
    reason: gradingReason(record),
    status: execution(record),
    missingTrace: !record.trace_id || !record.trace_project_name || record.trace_has_spans === false,
  };
}

export type RunRow = ReturnType<typeof describeRun>;

export function visibleRuns(rows: RunRow[], filter: RunFilter, order: RunQuery["order"], threshold: number) {
  const visible = rows.filter((row) => {
    switch (filter) {
      case "failed": return row.status.failed;
      case "unscored": return row.score == null;
      case "low": return row.score != null && row.score < threshold;
      case "missing-trace": return row.missingTrace;
      case "all": return true;
    }
  });
  if (order !== "original") {
    visible.sort(({ score: a }, { score: b }) => {
      if (a == null || b == null) return Number(a == null) - Number(b == null);
      return order === "asc" ? a - b : b - a;
    });
  }
  return visible;
}
