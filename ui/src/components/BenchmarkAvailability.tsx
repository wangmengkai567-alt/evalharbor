import { benchmarkStatus, type Capabilities } from "../api/benchmarkRuns";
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
  return (
    <section className="bench-availability" aria-label="运行条件">
      <div className="bench-availability-title">
        <strong><span className={`catalog-pill${row.available.length ? " can-run" : ""}`}>{benchmarkStatus(row)}</span> <span className="numeric">{dataset}</span></strong>
        <button type="button" onClick={onRefresh}>刷新状态</button>
      </div>
      {row.grader && <div>主评分器　{row.grader.id} · {row.grader.version}{!row.grader.official && "（非官方）"}</div>}
      {row.source && <div>样本来源　{row.source}{row.samples ? ` · ${row.samples} 条` : ""}</div>}
      {dataset === "traject-bench" && <div>使用随包样本，按智能体返回的工具调用记录和答案评分。</div>}
      {row.missing.length > 0 && <div>缺少模块　{row.missing.join("、")}</div>}
      {row.reasons.map((code) => <div className="bench-guidance" key={code}>{capabilities.guidance[code]}</div>)}
    </section>
  );
}
