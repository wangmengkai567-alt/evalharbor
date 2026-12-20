import { benchmarkStatus, reasonLabels, type Capabilities } from "../api/benchmarkRuns";
import "../styles/benchmarkAvailability.css";

interface Props {
  dataset: string;
  capabilities: Capabilities | null;
  error?: string;
  onRefresh: () => void;
}

export function BenchmarkAvailability({ dataset, capabilities, error, onRefresh }: Props) {
  const row = capabilities?.benchmarks[dataset];
  if (!capabilities || !row) {
    return <div className="bench-availability" role="status">
      {error || capabilities ? <>状态待确认 <button type="button" onClick={onRefresh}>重试</button></> : "正在核对运行条件…"}
    </div>;
  }
  const combinations = Object.entries(row.combinations);
  const reasons = new Set(combinations.flatMap(([, pair]) => pair.reasons));
  const common = [...reasons].filter((code) => combinations.every(([, pair]) => pair.reasons.includes(code)));
  return (
    <section className="bench-availability" aria-label="运行条件">
      <div className="bench-availability-title">
        <strong><span className={`catalog-pill${row.available.length ? " can-run" : ""}`}>{benchmarkStatus(row)}</span> <span className="numeric">{dataset}</span></strong>
        <button type="button" onClick={onRefresh}>刷新状态</button>
      </div>
      {row.grader && <div>主评分器　{row.grader.id} · {row.grader.version}{!row.grader.official && "（非官方）"}</div>}
      {row.source && <div>样本来源　{row.source}{row.samples ? ` · ${row.samples} 条` : ""}</div>}
      {dataset === "traject-bench" && <div>仅运行随包样本，内置执行器需支持函数调用。</div>}
      {row.domains.length > 0 && <div>适用领域　{row.domains.join("、")}，组合可运行后可选。</div>}
      {row.task_filters && <div>专用筛选　可运行后可指定任务 ID 或排除类别，两项互斥。</div>}
      {row.missing.length > 0 && <div>缺少模块　{row.missing.join("、")}</div>}
      {common.map((code) => <div className="bench-guidance" key={code}>{capabilities.guidance[code]}</div>)}
      <details>
        <summary>框架兼容性 · {row.available.length} / {combinations.length} 可运行</summary>
        {combinations.length === 0 && <p>当前未登记框架组合。</p>}
        <ul>
          {combinations.map(([id, pair]) => {
            const agent = capabilities.agents[id];
            return <li key={id}>
              <strong>{id}</strong>
              <span>{pair.runnable ? "可运行" : pair.reasons.map((code) => reasonLabels[code]).join(" · ")}
                {agent?.isolated && "（独立环境）"}
                {agent?.missing.length > 0 && <small>缺少 {agent.missing.join("、")}</small>}
              </span>
            </li>;
          })}
        </ul>
        {[...reasons].filter((code) => !common.includes(code)).map((code) => (
          <div className="bench-guidance" key={code}>{capabilities.guidance[code]}</div>
        ))}
      </details>
    </section>
  );
}
