import { recordCost, recordTokenUsage } from "./eval";
import { columnTitle, comparisonTables, deltaText, method, rowIssues, scoreText, type Comparison } from "./comparison";

// Only export explicitly selected metadata, scores and measurements. Never serialize a run.
function printable(value: unknown) {
  const text = String(value ?? "");
  return /(?:bearer\s+|(?:api[_-]?key|password|secret|authorization|access[_-]?token)\s*[:=]|\bsk-[a-z0-9_-]{12,}|:\/\/[^/\s]+@)/i.test(text)
    ? "[已隐藏]" : text;
}

function csvCell(value: unknown) {
  let text = printable(value);
  if (typeof value === "string" && /^\s*[=+@\-＝＋＠－]/u.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}

function csvReport(result: Comparison, generated: string) {
  const { columns, rows, common, paired, reasons } = result;
  const keys = Object.keys(columns[0].config);
  const lines: unknown[][] = [[
    "生成时间", "实验", "实验 ID", ...keys, "总样本数", "共有样本数", "有效配对数", "缺失样本数",
    "全量样本均分", "配对样本均分", "配对差值", "有效主评分覆盖", "成本合计及覆盖", "耗时合计及覆盖",
    "Token 合计及覆盖", "运行异常", "评分异常", "样本 ID", "是否共有", "是否有效配对", "样本均分", "样本差值", "重复次数编号",
    "主评分", "执行状态", "成本 USD", "耗时 ms", "Token", "轨迹可用", "异常", "比较限制", "统计口径",
  ]];
  for (const row of rows) {
    columns.forEach((column, index) => {
      const cell = row.cells[index];
      const runs = new Map(cell?.runs.map((run) => [run.record.repetition_number, run]));
      for (let rep = 1; rep <= (cell ? column.exp.repetitions : 1); rep++) {
        const run = runs.get(rep);
        lines.push([
          generated, columnTitle(index), column.exp.id, ...Object.values(column.config),
          column.exp.result_summary.example_count, common, paired, column.missing,
          column.exp.result_summary.primary.sample_mean, column.pairedMean, index ? column.delta : null,
          column.stats["有效主评分覆盖"], column.stats["成本合计（含估算）"], column.stats["耗时合计"], column.stats["Token 合计"],
          column.stats["运行异常"], column.stats["评分异常"], row.label, row.common ? "是" : "否", row.exclusion ? "否" : "是", cell?.score, index ? row.deltas[index] : null,
          cell ? rep : null, run?.score, run?.status.label ?? (cell ? "缺失运行" : "缺失样本"),
          run && recordCost(run.record), run?.record.latency_ms, run && recordTokenUsage(run.record),
          run && (run.missingTrace ? "否" : "是"), rowIssues(row), reasons.join("、"), method,
        ]);
      }
    });
  }
  return "\ufeff" + lines.map((line) => line.map(csvCell).join(",")).join("\r\n");
}

function escapeHtml(value: unknown) {
  return printable(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function table(label: string, headers: string[], rows: string[][]) {
  const head = headers.map((value) => `<th scope="col">${escapeHtml(value)}</th>`).join("");
  const body = rows.map(([title, ...values]) =>
    `<tr><th scope="row">${escapeHtml(title)}</th>${values.map((value) => `<td>${escapeHtml(value)}</td>`).join("")}</tr>`).join("");
  return `<div class="table-region" role="region" aria-label="${escapeHtml(label)}" tabindex="0">
<table style="--columns:${headers.length}"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

function htmlReport(result: Comparison, generated: string) {
  const { columns, rows, reasons, common, paired } = result;
  const tables = comparisonTables(result);
  const headers = columns.map((col, i) => columnTitle(i) + " · " + col.exp.id);
  const issues = rows.filter((row) => rowIssues(row)).map((row) => [row.label, rowIssues(row)]);
  const details = rows.map((row) => [
    row.label, ...row.cells.map((cell, i) => {
      if (!cell) return "缺失样本";
      const repeats = cell.runs.map((run) => `第 ${run.record.repetition_number} 次 ${scoreText(run.score)}`);
      const delta = i && !row.exclusion ? " · 差 " + deltaText(row.deltas[i]) : "";
      return [scoreText(cell.score) + delta, ...repeats].join(" / ");
    }), row.exclusion || "有效配对",
  ]);
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>实验对比报告</title><style>
:root {
  color-scheme: light;
  --card: #fff;
  --card-2: #f2f4f7;
  --text: #17212b;
  --text-2: #475467;
  --hair: #d0d5dd;
  --accent: #0f766e;
  --accent-weak: #eaf6f4;
}
@page { size: A4 landscape; margin: 14mm; }
* { box-sizing: border-box; }
body { margin: 24px auto; padding-inline: 16px; max-width: 1150px; color: var(--text); font: 14px/1.6 system-ui, sans-serif; }
h1, h2 { break-after: avoid; }
h1 { margin: 0; font-size: 24px; }
h2 { font-size: 18px; margin: 24px 0 8px; }
p { color: var(--text-2); }
.report-counts { display: inline-block; padding: 6px 10px; color: var(--accent); background: var(--accent-weak); border-radius: 6px; }
.table-region { overflow-x: auto; }
.table-region:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
table { width: 100%; min-width: calc(var(--columns) * 6rem); border-collapse: collapse; table-layout: fixed; }
td, th { padding: 7px 10px; border: 1px solid var(--hair); text-align: left; overflow-wrap: anywhere; vertical-align: top; font-variant-numeric: tabular-nums; }
th { font-weight: 600; }
thead th { background: var(--card-2); }
tbody th { background: var(--card); }
tr { break-inside: avoid; }
@media (max-width: 480px) { body { margin-block: 16px; } td, th { padding: 6px 8px; } }
@media print {
  body { margin: 0; padding: 0; font-size: 10pt; }
  .table-region { overflow: visible; }
  table { min-width: 0; }
  thead { display: table-header-group; }
  td, th { padding: 4px; }
}
</style></head><body><h1>实验对比报告</h1><p>生成时间 ${generated} · 全部 ${columns.length} 场实验 · 全部计划样本</p>
<strong class="report-counts">样本并集 ${rows.length}　共有样本 ${common}　有效配对 ${paired}</strong>
<p>${method} 资源覆盖以计划运行数为分母。— 表示无可用值。</p>
${reasons.length ? "<p>仅展示原始统计 · " + escapeHtml(reasons.join("、")) + "</p>" : ""}
<h2>配置与样本范围</h2>${table("配置与样本范围", ["配置", ...headers], tables.config)}
<h2>全量与配对统计</h2>${table("全量与配对统计", ["指标", ...headers], tables.stats)}
<h2>异常清单</h2>${issues.length ? table("异常清单", ["样本 ID", "原因"], issues) : "<p>未发现样本异常</p>"}
<h2>样本与重复评分</h2>${table("样本与重复评分", ["样本 ID", ...headers, "配对状态"], details)}
</body></html>`;
}

export function downloadReport(result: Comparison, format: "csv" | "html") {
  const generated = new Date().toISOString();
  const content = format === "csv" ? csvReport(result, generated) : htmlReport(result, generated);
  const url = URL.createObjectURL(new Blob([content], { type: `text/${format};charset=utf-8` }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `experiment-comparison.${format}`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
