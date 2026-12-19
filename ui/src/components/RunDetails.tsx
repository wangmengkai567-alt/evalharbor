import { useLayoutEffect, useRef } from "react";
import { routeUrl } from "../navigation";
import { formatScore } from "../utils/eval";
import { runTarget, type RunRow } from "../utils/runs";

interface Props {
  rows: RunRow[];
  selected: RunRow | null;
  onView: (row: RunRow) => void;
  filtered: boolean;
  onClearFilter?: () => void;
}

export function RunDetails({ rows, selected, onView, filtered, onClearFilter }: Props) {
  const card = useRef<HTMLElement>(null);
  const active = useRef<HTMLTableRowElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (active.current) active.current.scrollIntoView({ block: "center" });
    else {
      if (list.current) list.current.scrollTop = 0;
      if (filtered) card.current?.scrollIntoView({ block: "nearest" });
    }
  }, [selected, rows, filtered]);

  return (
    <section className="card run-details" aria-labelledby="run-details-title" ref={card}>
      <h2 id="run-details-title" className="card-label">样本明细 · {rows.length} 次运行</h2>
      {rows.length ? (
        <div className="run-table-wrap" ref={list}>
          <table>
            <thead>
              <tr><th>样本</th><th>重复序号</th><th>执行状态</th><th>主评分</th><th>评分原因</th><th>操作</th></tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const { record, label, status, score, reason } = row;
                const instruction = record.input?.instruction ?? record.input?.question;
                return (
                  <tr key={row.key} ref={selected === row ? active : null} aria-current={selected === row || undefined}>
                    <td>
                      <strong title={record.example_id}>{label}</strong>
                      {typeof instruction === "string" && <small title={instruction}>{instruction}</small>}
                      {!record.in_plan && <small>计划外 · 不计入摘要</small>}
                    </td>
                    <td>第 {record.repetition_number} 次</td>
                    <td><span className={`pill status ${status.kind}`} data-status={status.code}>{status.label}</span></td>
                    <td title={score == null ? "无有效主评分" : String(score)}>{formatScore(score)}</td>
                    <td>{reason.length > 90
                      ? <details><summary>{reason.slice(0, 70)}…</summary>{reason}</details>
                      : reason}</td>
                    <td>
                      <a className="console-link" href={routeUrl("trace", record.experiment_id, { target: runTarget(record) }).href}
                        aria-label={`查看轨迹 · ${label} 第 ${record.repetition_number} 次`}
                        onClick={(event) => {
                          if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0) return;
                          event.preventDefault();
                          onView(row);
                        }}>查看轨迹</a>
                      {row.missingTrace && <small>{record.trace_id ? "缺轨迹记录" : "缺轨迹 ID"}</small>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : <p className="muted" role="status">
        {onClearFilter ? "没有符合筛选条件的运行。" : "该实验尚无运行记录。"}
        {onClearFilter && <button type="button" className="console-link" onClick={onClearFilter}>清除筛选</button>}
      </p>}
    </section>
  );
}
