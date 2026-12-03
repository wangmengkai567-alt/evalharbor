import type { AgentInfo, ExperimentSummary } from "../api/types";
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
  runOptions: ExperimentSummary[];
  agentOptions: { agent: AgentInfo; exp: ExperimentSummary }[];
  selectedAgent: AgentInfo | null;
  selectedExperimentId: string;
  onRunChange: (experimentId: string) => void;
}

export function TraceControls({
  benchmarkName,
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
        <strong>{benchmarkName}</strong>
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
