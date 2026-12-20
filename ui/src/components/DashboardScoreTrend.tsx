import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { ExperimentSummary } from "../api/types";
import { agentDisplayName, dbAgentFromExperiment } from "../utils/dbIdentity";
import { coverage, formatScore } from "../utils/eval";
import { runLabel } from "./TraceControls";

export interface ScoredExperiment {
  experiment: ExperimentSummary;
  score: number;
}

const dateLabel = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit" });

const pointTimeLabel = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
});

interface Position {
  x: number;
  y: number;
}

// Use monotone cubic segments to preserve the bounds between observations.
function trendPath(points: Position[]): string {
  if (!points.length) return "";
  const slopes = points.slice(1).map((point, index) => {
    const previous = points[index];
    return point.x === previous.x ? 0 : (point.y - previous.y) / (point.x - previous.x);
  });
  const tangents = points.map((_, index) => {
    if (index === 0) return slopes[0] ?? 0;
    if (index === points.length - 1) return slopes[index - 1];
    const before = slopes[index - 1];
    const after = slopes[index];
    return before * after <= 0 ? 0 : 2 * before * after / (before + after);
  });
  const segments = points.slice(1).map((point, index) => {
    const previous = points[index];
    const dx = (point.x - previous.x) / 3;
    return dx === 0 ? `L ${point.x} ${point.y}`
      : `C ${previous.x + dx} ${previous.y + tangents[index] * dx} ${point.x - dx} ${point.y - tangents[index + 1] * dx} ${point.x} ${point.y}`;
  });
  return [`M ${points[0].x} ${points[0].y}`, ...segments].join(" ");
}

export function DashboardScoreTrend({ scores }: { scores: ScoredExperiment[] }) {
  const id = useId();
  const chart = useRef<HTMLDivElement>(null);
  const [{ width, height }, setSize] = useState({ width: 0, height: 0 });
  const [selectedId, setSelectedId] = useState<string>();
  const [keyboard, setKeyboard] = useState(false);
  const samples = scores.flatMap((sample) => {
    const time = Date.parse(sample.experiment.created_at ?? "");
    return Number.isFinite(time) ? [{ ...sample, time }] : [];
  }).sort((a, b) => a.time - b.time);

  const hasSamples = samples.length > 0;

  useEffect(() => {
    const element = chart.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize({ width, height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [hasSamples]);

  if (!hasSamples) return <p className="dashboard-trend-empty">暂无带时间的评分记录。</p>;

  const first = samples[0].time;
  const last = samples[samples.length - 1].time;
  const high = Math.max(1, ...samples.map(({ score }) => score));
  const low = Math.min(0, ...samples.map(({ score }) => score));
  const yTicks = width < 430 ? 2 : 4;
  const left = Math.min(48, width * 0.19);
  const right = Math.max(left, width - 21);
  const top = 12;
  const bottom = Math.max(top, height - 26);
  const plot = samples.map((sample) => ({
    ...sample,
    x: first === last ? (left + right) / 2 : left + (sample.time - first) / (last - first) * (right - left),
    y: bottom - (sample.score - low) / (high - low) * (bottom - top),
  }));
  const selectedIndex = plot.findIndex(({ experiment }) => experiment.id === selectedId);
  const active = plot[selectedIndex];
  const agent = active && dbAgentFromExperiment(active.experiment);
  const framework = agent ? agentDisplayName(agent.label) : "框架未记录";
  const result = active?.experiment.result_summary;
  const activeCoverage = result ? coverage(result.metric ? result.valid : null, result.planned) : "";
  const coverageCount = result?.metric && result.planned > 0 ? result.valid + "/" + result.planned : "—";
  const path = trendPath(plot);
  const canConnect = plot.length > 1 && first !== last;
  const labelTimes = first === last ? [first] : width < 430 ? [first, last] : [first, first + (last - first) / 2, last];
  const chartDates = [...new Set(labelTimes.map((time) => dateLabel.format(time)))];

  function selectPointer(event: PointerEvent<HTMLDivElement>) {
    if (!width) return;
    const element = event.currentTarget;
    const rect = element.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    element.style.setProperty("--trend-pointer-x", x + "px");
    element.style.setProperty("--trend-pointer-y", y + "px");
    element.dataset.pointer = event.pointerType;
    const nearest = plot.reduce((best, point) => {
      const dx = Math.abs(point.x - x);
      const bestDx = Math.abs(best.x - x);
      return dx < bestDx || (dx === bestDx && Math.abs(point.y - y) < Math.abs(best.y - y)) ? point : best;
    });
    setKeyboard(false);
    setSelectedId(nearest.experiment.id);
  }

  function selectKey(event: KeyboardEvent<HTMLDivElement>) {
    let index: number;
    switch (event.key) {
      case "ArrowLeft": index = Math.max(0, selectedIndex - 1); break;
      case "ArrowRight": index = Math.min(plot.length - 1, selectedIndex + 1); break;
      case "Home": index = 0; break;
      case "End": index = plot.length - 1; break;
      case "Escape":
        setSelectedId(undefined);
        delete event.currentTarget.dataset.pointer;
        return;
      default: return;
    }
    event.preventDefault();
    delete event.currentTarget.dataset.pointer;
    setKeyboard(true);
    setSelectedId(plot[index].experiment.id);
  }

  return (
    <figure className="dashboard-trend">
      <div ref={chart} className="dashboard-trend-plot" tabIndex={0} role="group" aria-label="样本均分趋势"
        aria-describedby={id + "-instructions"}
        onPointerMove={(event) => { if (event.pointerType !== "touch") selectPointer(event); }}
        onPointerUp={(event) => { if (event.pointerType === "touch") selectPointer(event); }}
        onPointerLeave={(event) => {
          delete event.currentTarget.dataset.pointer;
          if (!keyboard && event.pointerType !== "touch") setSelectedId(undefined);
        }}
        onFocus={(event) => {
          if (!event.currentTarget.matches(":focus-visible")) return;
          setKeyboard(true);
          setSelectedId((current) => current ?? plot[0].experiment.id);
        }}
        onBlur={() => { setKeyboard(false); setSelectedId(undefined); }}
        onKeyDown={selectKey}>
        <span className="dashboard-a11y" id={id + "-instructions"}>
          {plot.length} 个数据点。按左右方向键查看，按 Escape 关闭详情。
        </span>
        {width > 0 && height > 0 && <svg viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
          <defs>
            <linearGradient id={id + "-line"}><stop stopColor="#acafff" /><stop offset="1" stopColor="#a4daff" /></linearGradient>
            <linearGradient id={id + "-area"} x2="0" y2="1">
              <stop stopColor="#748efa" stopOpacity=".35" /><stop offset="1" stopColor="#748efa" stopOpacity=".025" />
            </linearGradient>
          </defs>
          {Array.from({ length: yTicks + 1 }, (_, index) => {
            const ratio = index / yTicks;
            const y = top + (bottom - top) * ratio;
            return <g key={index}><line className="dashboard-trend-grid" x1={left} x2={right} y1={y} y2={y} />
              <text x={0} y={y} dominantBaseline="central">{(high - (high - low) * ratio).toFixed(2)}</text>
            </g>;
          })}
          {labelTimes.map((time, index) => {
            const x = first === last ? (left + right) / 2 : left + (time - first) / (last - first) * (right - left);
            return (chartDates.length === 1 && index !== 0) || (index > 0 && dateLabel.format(time) === dateLabel.format(labelTimes[index - 1]))
              ? null : <g key={time}><line className="dashboard-trend-grid" x1={x} x2={x} y1={top} y2={bottom} />
                <text x={chartDates.length === 1 ? (left + right) / 2 : x} y={height - 6} textAnchor="middle">{dateLabel.format(time)}</text>
              </g>;
          })}
          {canConnect && <path d={`${path} L ${plot[plot.length - 1].x} ${bottom} H ${plot[0].x} Z`} fill={`url(#${id}-area)`} />}
          {plot.length > 1 && <path className="dashboard-trend-line" d={path} stroke={`url(#${id}-line)`} />}
          {active && <line className="dashboard-trend-guide" x1={active.x} x2={active.x} y1={top} y2={bottom} />}
          {plot.map(({ experiment, x, y }) =>
            <circle className="dashboard-trend-point" key={experiment.id} cx={x} cy={y} r={plot.length === 1 ? 4 : 3} />)}
          {active && <g className="dashboard-trend-selected">
            <circle cx={active.x} cy={active.y} r={10} /><circle cx={active.x} cy={active.y} r={4.5} />
          </g>}
        </svg>}
        {active && width > 0 && (
          <div className="dashboard-trend-tip" aria-hidden="true" style={{
            left: Math.max(2, Math.min(width - 168, active.x + (active.x > width - 175 ? -174 : 13))),
            top: active.y > 96 ? active.y - 90 : Math.min(height - 85, active.y + 12),
          }}>
            <header><strong>{framework}</strong><time dateTime={new Date(active.time).toISOString()}>{pointTimeLabel.format(active.time)}</time></header>
            <dl>
              <div><dt>样本均分</dt><dd className="numeric">{formatScore(active.score)}</dd></div>
              <div><dt>主评分覆盖</dt><dd className="numeric" title={activeCoverage}>{coverageCount}</dd></div>
            </dl>
          </div>
        )}
        <span className="dashboard-a11y" aria-live="polite">
          {active && keyboard && [runLabel(active.experiment), framework, "样本均分 " + formatScore(active.score), "主评分覆盖 " + activeCoverage].join("，")}
        </span>
      </div>
      <figcaption><span>样本均分</span><span>{first === last ? dateLabel.format(first) : dateLabel.format(first) + " – " + dateLabel.format(last)}</span></figcaption>
    </figure>
  );
}
