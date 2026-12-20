import { useEffect, useMemo, useRef, useState } from "react";
import { getComparisonData, type ComparisonData } from "../api/experiments";
import type { ExperimentRecord, ExperimentSummary } from "../api/types";
import { COMPARISON_FILTERS, type ComparisonQuery, type Navigate } from "../navigation";
import {
  columnTitle, compareExperiments, comparisonTables, deltaText, method, rowIssues, scoreText,
  type Comparison, type ComparisonRow,
} from "../utils/comparison";
import { downloadReport } from "../utils/comparisonReport";
import { runTarget } from "../utils/runs";
import { clearSpotlight, trackSpotlight } from "../utils/spotlight";
import { runLabel } from "./TraceControls";

interface Props {
  query: ComparisonQuery;
  experiments: ExperimentSummary[];
  loading: boolean;
  loadFailed: boolean;
  navigate: Navigate;
}

export function ExperimentComparison({ query, experiments, loading, loadFailed, navigate }: Props) {
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{ key: string; data?: ComparisonData[]; error?: string }>();
  const ids = query.ids.join(",");
  const selected = useMemo(() => ids.split(",").flatMap((id) => experiments.find((exp) => exp.id === id) ?? []),
    [experiments, ids]);
  const invalid = selected.find((exp) => exp.versionError);
  const unavailable = selected.length !== query.ids.length;
  const workspaceFailed = unavailable && loadFailed;
  const blocked = !loading && (invalid?.versionError || (!workspaceFailed && unavailable && "所选实验不存在或已删除。"));
  const key = !blocked && !loading && !workspaceFailed ? JSON.stringify([attempt, selected.map((exp) => [exp.id, exp.result_summary.revision])]) : "";
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    Promise.all(ids.split(",").map((id) => getComparisonData(id, controller.signal))).then(
      (data) => { if (!controller.signal.aborted) setLoaded({ key, data }); },
      (error: Error) => { if (!controller.signal.aborted) setLoaded({ key, error: error.message }); },
    );
    return () => controller.abort();
  }, [key, ids]);
  const current = loaded?.key === key ? loaded : undefined;
  const data = current?.data;
  const outdated = data?.some((d, i) => d.revision !== selected[i].result_summary.revision
    || d.samples.length !== selected[i].result_summary.example_count);
  const result = useMemo(() => data && !outdated ? compareExperiments(selected, data) : null, [selected, data, outdated]);
  const error = blocked || current?.error || (outdated && "实验数据已变化，正在等待最新统计。");
  return <div className="console-page comparison">
    <div className="console-page-heading">
      <div><h1>对比分析</h1><p>{query.ids.length} 场实验 · 按计划样本对齐，导出包含全部样本</p></div>
      <div className="comparison-actions">
        <button className="console-secondary" onClick={() => navigate("experiments")}>调整选择</button>
        {result && <>
          <button className="console-secondary" onClick={() => downloadReport(result, "csv")}>导出 CSV 明细</button>
          <button className="console-primary" onClick={() => downloadReport(result, "html")}>导出 HTML 报告</button>
        </>}
      </div>
    </div>
    {error ? <p role="alert" className="console-alert">{error}
      {!blocked && <button className="console-link" onClick={() => setAttempt(attempt + 1)}>重试</button>}
    </p> : result ? <ComparisonDetails result={result} query={query} navigate={navigate} />
      : !workspaceFailed && <p role="status" className="console-empty">正在读取样本快照和评分…</p>}
  </div>;
}

function Matrix({ result, rows, name }: { result: Comparison; rows: string[][]; name: string }) {
  return <div className="compare-scroll" role="region" aria-label={name} tabIndex={0}>
    <table aria-label={name}>
      <thead><tr><th>{name}</th>{result.columns.map(({ exp }, i) =>
        <th key={exp.id}>{columnTitle(i)} · {runLabel(exp)}</th>)}</tr></thead>
      <tbody>{rows.map(([label, ...values]) => (
        <tr key={label} className={new Set(values).size > 1 ? "compare-different" : ""}>
          <th scope="row">{label}</th>{values.map((value, i) => <td key={i}>{value}</td>)}
        </tr>
      ))}</tbody>
    </table>
  </div>;
}

function matches(row: ComparisonRow, filter: ComparisonQuery["filter"]) {
  switch (filter) {
    case "all": return true;
    case "common": return row.common;
    case "paired": return !row.exclusion;
    case "missing": return !row.common;
    case "excluded": return !!row.exclusion;
    case "low": return row.cells.some((cell) => cell?.score != null && cell.score < 0.5);
    case "issues": return !!rowIssues(row);
  }
}

function ScoreTriplet({ baseline, candidate, delta }: {
  baseline: number | null;
  candidate: number | null;
  delta: number | null;
}) {
  return <dl className="compare-score-triplet">
    <div><dt>基准分</dt><dd>{scoreText(baseline)}</dd></div>
    <div><dt>对照分</dt><dd>{scoreText(candidate)}</dd></div>
    <div><dt>差值</dt><dd className="compare-score-difference">{deltaText(delta)}</dd></div>
  </dl>;
}

function SampleTraceLinks({ cell, label, onView }: {
  cell: NonNullable<ComparisonRow["cells"][number]>;
  label: string;
  onView: (record: ExperimentRecord) => void;
}) {
  if (!cell.runs.length) return null;
  return <div className="compare-traces">
    {cell.runs.map(({ record, score, missingTrace, key }) => (
      <button key={key} type="button" className="console-link" disabled={missingTrace}
        aria-label={`${label} 第 ${record.repetition_number} 次${missingTrace ? "无轨迹" : "查看轨迹"}`}
        onClick={() => onView(record)}>
        第 {record.repetition_number} 次 · {scoreText(score)} {missingTrace ? "无轨迹" : "查看轨迹"}
      </button>
    ))}
  </div>;
}

const PAGE_SIZE = 20;

function ComparisonDetails({ result, query, navigate }: Pick<Props, "query" | "navigate"> & { result: Comparison }) {
  const { columns, rows, common, paired, reasons } = result;
  const [baseline, ...candidates] = columns;
  const tables = comparisonTables(result);
  const focusedRow = useRef<HTMLTableRowElement>(null);
  const focusedSample = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (!query.focus) return;
    const frame = requestAnimationFrame(() => {
      const element = focusedRow.current?.getClientRects().length ? focusedRow.current : focusedSample.current;
      element?.scrollIntoView({ block: "center" });
    });
    return () => cancelAnimationFrame(frame);
  }, [query.focus]);
  const isFocused = (row: ComparisonRow) => Boolean(query.focus && row.cells.some((cell) => cell?.sample.example_id === query.focus));
  function viewTrace(record: ExperimentRecord) {
    const comparison = { ...query, focus: record.example_id };
    navigate("experiments", undefined, { comparison, replace: true });
    navigate("trace", record.experiment_id, { comparison, target: runTarget(record) });
  }
  const update = (changes: Partial<ComparisonQuery>) =>
    navigate("experiments", undefined, { comparison: { ...query, page: 1, focus: undefined, ...changes }, replace: true });
  const visible = rows.filter((row) => matches(row, query.filter)).sort((a, b) =>
    (query.sort === "change" && b.change - a.change) || a.label.localeCompare(b.label, "zh-CN", { numeric: true }));
  const pages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const page = Math.min(pages, query.page);
  const pageRows = visible.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  return <>
    <section className="dashboard-card compare-card compare-summary console-ink-surface console-spotlight"
      onPointerMove={trackSpotlight} onPointerLeave={clearSpotlight}>
      <header><h2>配对样本均分</h2>
        <label>基准实验
          <select value={query.ids[0]} onChange={(e) => update({
            ids: [e.target.value, ...query.ids.filter((id) => id !== e.target.value)],
          })}>
            {columns.map(({ exp }) => <option key={exp.id} value={exp.id}>{runLabel(exp)} · {exp.dataset_name}</option>)}
          </select>
        </label>
      </header>
      <ul className="compare-score-list">
        {candidates.map(({ exp, pairedMean, delta }, index) => (
          <li key={exp.id}>
            <h3>{columnTitle(index + 1)} · {runLabel(exp)}</h3>
            <ScoreTriplet baseline={baseline.pairedMean} candidate={pairedMean} delta={delta} />
          </li>
        ))}
      </ul>
      <div className="compare-counts">
        <span>样本并集 <strong>{rows.length}</strong></span>
        <span>共有样本 <strong>{common}</strong></span>
        <span>部分实验缺失 <strong>{rows.length - common}</strong></span>
        <span>有效配对 <strong>{paired}</strong></span>
      </div>
      {reasons.length > 0 && <p className="console-alert" role="alert">{reasons.join("、")}。仅展示原始统计，不计算差值或排名。</p>}
      <p>差值为对照分减基准分，仅统计有效配对。</p>
    </section>
    <details className="dashboard-card compare-card compare-extra">
      <summary>配置与资源用量</summary>
      <h3>配置与样本范围</h3>
      <Matrix result={result} rows={tables.config} name="配置项" />
      <p>带色标的行表示配置有差异。— 表示未记录。{result.crossVersion && "跨版本需核对稳定 ID、用例内容和判分规则。"}</p>
      <h3>评分与资源用量</h3>
      <Matrix result={result} rows={tables.stats} name="指标" />
      <p>{method} 资源用量仅合计已知值，括号内为计划运行覆盖率。</p>
    </details>
    <section className="dashboard-card compare-card">
      <header><h2>样本明细 · {visible.length} 条</h2>
        <div className="comparison-actions">
          <label>范围<select aria-label="样本范围筛选" value={query.filter} onChange={(e) => update({ filter: e.target.value as ComparisonQuery["filter"] })}>
            {Object.entries(COMPARISON_FILTERS).map(([key, label]) =>
              <option key={key} value={key}>{label}{key === "low" ? "（任一场低于 0.5）" : ""}</option>)}
          </select></label>
          <label>排序<select aria-label="对比排序" value={query.sort} onChange={(e) => update({ sort: e.target.value as ComparisonQuery["sort"] })}>
            <option value="change">变化最大优先</option><option value="id">样本 ID</option>
          </select></label>
        </div>
      </header>
      <div className="compare-scroll compare-sample-table" role="region" aria-label="样本对比表" tabIndex={0}>
        <table aria-label="样本明细">
          <thead><tr><th>样本 ID</th>{columns.map(({ exp }, i) =>
            <th key={exp.id}>{columnTitle(i)} · {runLabel(exp)}</th>)}<th>配对及异常</th></tr></thead>
          <tbody>{pageRows.map((row) => <tr key={row.id}
            ref={isFocused(row) ? focusedRow : undefined} aria-current={isFocused(row) || undefined}>
            <th scope="row">{row.label}</th>
            {row.cells.map((cell, i) => <td key={i}>
              {!cell ? "缺失样本" : <>
                <strong>{scoreText(cell.score)}</strong>
                {i > 0 && !row.exclusion && <span className="compare-delta">差 {deltaText(row.deltas[i])}</span>}
                <SampleTraceLinks cell={cell} label={`${row.label} ${columnTitle(i)}`} onView={viewTrace} />
              </>}
            </td>)}
            <td>{!row.exclusion && <strong>有效配对</strong>}<small>{rowIssues(row)}</small></td>
          </tr>)}</tbody>
        </table>
      </div>
      {pageRows.length > 0 && <ul className="compare-sample-list" aria-label="样本明细">
        {pageRows.map((row) => {
          const issues = rowIssues(row);
          return (
            <li key={row.id} ref={isFocused(row) ? focusedSample : undefined} aria-current={isFocused(row) || undefined}>
              <h3>{row.label}</h3>
              {candidates.map(({ exp }, index) => {
                const i = index + 1;
                return <div className="compare-sample-scores" key={exp.id}>
                  {candidates.length > 1 && <h4>{columnTitle(i)}</h4>}
                  <ScoreTriplet baseline={row.cells[0]?.score ?? null} candidate={row.cells[i]?.score ?? null} delta={row.deltas[i]} />
                </div>;
              })}
              {row.exclusion && <p>{row.exclusion}</p>}
              {(issues !== row.exclusion || row.cells.some((cell) => cell?.runs.length)) && <details className="compare-sample-evidence">
                <summary>{issues ? "查看轨迹与异常" : "查看运行轨迹"}</summary>
                {issues && issues !== row.exclusion && <p>{issues}</p>}
                {row.cells.map((cell, i) => cell && cell.runs.length > 0 && (
                  <div className="compare-sample-traces" key={columns[i].exp.id}>
                    <strong>{columnTitle(i)}</strong>
                    <SampleTraceLinks cell={cell} label={`${row.label} ${columnTitle(i)}`} onView={viewTrace} />
                  </div>
                ))}
              </details>}
            </li>
          );
        })}
      </ul>}
      {!visible.length && <p className="console-empty" role="status">
        {query.filter === "all" ? "所选实验暂无样本。" : "没有符合筛选条件的样本。"}
        {query.filter !== "all" && <button type="button" className="console-link" onClick={() => update({ filter: "all" })}>显示全部样本</button>}
      </p>}
      {pages > 1 && <footer className="comparison-actions">
        <button className="console-secondary" disabled={page <= 1} onClick={() => update({ page: page - 1 })}>上一页</button>
        第 {page} / {pages} 页
        <button className="console-secondary" disabled={page === pages} onClick={() => update({ page: page + 1 })}>下一页</button>
      </footer>}
    </section>
  </>;
}
