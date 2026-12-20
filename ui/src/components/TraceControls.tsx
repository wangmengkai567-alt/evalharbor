import { datasetVersionLabel } from "../api/generatedDatasets";
import type { AgentInfo, ExperimentSummary } from "../api/types";
import { RUN_FILTERS, type RunQuery, type RunFilter } from "../navigation";
import { agentDisplayName } from "../utils/dbIdentity";

const runTimeFormat = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

function displayExperimentId(value: string): string {
  try {
    return atob(value).match(/^Experiment:(.+)$/)?.[1] ?? value;
  } catch {
    return value;
  }
}

export function runLabel(experiment: ExperimentSummary): string {
  const id = displayExperimentId(experiment.id);
  const date = new Date(experiment.created_at ?? "");
  const time = Number.isFinite(date.getTime()) ? runTimeFormat.format(date) : "时间未知";
  return `第 ${id} 次 · ${time}`;
}

interface Props {
  benchmarkName: string;
  datasetVersionId?: string;
  runOptions: ExperimentSummary[];
  agentOptions: { agent: AgentInfo; exp: ExperimentSummary }[];
  selectedAgent: AgentInfo | null;
  selectedExperimentId: string;
  onRunChange: (experimentId: string) => void;
}

export function TraceControls({
  benchmarkName,
  datasetVersionId,
  runOptions,
  agentOptions,
  selectedAgent,
  selectedExperimentId,
  onRunChange,
}: Props) {
  return (
    <div className="trace-controls">
      <div className="trace-select-field trace-bench">
        <span>基准测试</span>
        <strong title={datasetVersionId ? `${benchmarkName} · 实际运行${datasetVersionLabel(datasetVersionId)}` : benchmarkName}>
          {benchmarkName}{datasetVersionId && <> · 实际运行<span className="numeric">{datasetVersionLabel(datasetVersionId)}</span></>}
        </strong>
      </div>
      <label className="trace-select-field">
        <span>智能体框架</span>
        <select
          value={selectedAgent?.id ?? ""}
          onChange={(event) => {
            const option = agentOptions.find(({ agent }) => agent.id === event.currentTarget.value);
            if (option) onRunChange(option.exp.id);
          }}
        >
          {selectedAgent === null ? <option value="">未记录框架</option> : null}
          {agentOptions.map(({ agent }) => (
            <option key={agent.id} value={agent.id}>{agentDisplayName(agent.label)}</option>
          ))}
        </select>
      </label>
      <label className="trace-select-field">
        <span>实验编号 · 北京时间</span>
        <select value={selectedExperimentId} onChange={(event) => onRunChange(event.currentTarget.value)}>
          {runOptions.map((experiment) => (
            <option key={experiment.id} value={experiment.id}>{runLabel(experiment)}</option>
          ))}
        </select>
      </label>
    </div>
  );
}

interface RunControlsProps {
  query: RunQuery;
  count: number;
  total: number;
  targetState: "missing" | "hidden" | null;
  onChange: (changes: Partial<RunQuery>) => void;
}

export function RunControls({ query, count, total, targetState, onChange }: RunControlsProps) {
  return (
    <div className="run-controls">
      <div className="run-toolbar">
        <div className="run-filters" role="group" aria-label="筛选运行">
          {(Object.keys(RUN_FILTERS) as RunFilter[]).map((filter) => (
            <button key={filter} type="button" aria-pressed={query.filter === filter}
              onClick={() => onChange({ filter })}>{RUN_FILTERS[filter]}</button>
          ))}
        </div>
        {query.filter === "low" && (
          <label title="仅筛选有效主评分，不改变通过判定">主评分低于
            <input key={query.threshold} type="number" step="any" defaultValue={query.threshold}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
              }}
              onBlur={({ currentTarget: input }) => {
                if (Number.isFinite(input.valueAsNumber)) onChange({ threshold: input.valueAsNumber });
                else input.value = String(query.threshold);
              }} />
          </label>
        )}
        <label>排序
          <select value={query.order} onChange={(event) => onChange({ order: event.currentTarget.value as RunQuery["order"] })}>
            <option value="original">原始顺序</option>
            <option value="asc">主评分从低到高</option>
            <option value="desc">主评分从高到低</option>
          </select>
        </label>
        <span className="run-scope" role="status">明细 {count} / {total} 次 · 总体统计不随筛选变化</span>
      </div>
      {targetState && query.target && (
        <div className="run-notice" role="status">
          <span>样本 {query.target.exampleId || "ID 缺失"} · 第 {query.target.repetition || "?"} 次
            {targetState === "hidden" ? " 已被当前筛选隐藏" : " 在当前实验中未找到"}</span>
          {targetState === "hidden"
            ? <button type="button" className="console-link" onClick={() => onChange({ filter: "all" })}>清除筛选并定位</button>
            : <button type="button" className="console-link" onClick={() => onChange({ target: null })}>清除定位</button>}
        </div>
      )}
    </div>
  );
}
