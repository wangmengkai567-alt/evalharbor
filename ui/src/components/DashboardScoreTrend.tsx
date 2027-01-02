import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { ExperimentSummary } from "../api/types";
import { agentDisplayName, dbAgentFromExperiment } from "../utils/dbIdentity";
import { formatScore } from "../utils/eval";
import { trackSpotlight } from "../utils/spotlight";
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

interface TrendProps {
  samples: ExperimentSummary[];
  mode: "runs" | "scores";
  onOpen: (id: string) => void;
}

export function DashboardScoreTrend({ samples: experiments, mode, onOpen }: TrendProps) {
  const runs = mode === "runs";
  const id = useId();
  const chart = useRef<HTMLDivElement>(null);
  const [{ width, height }, setSize] = useState({ width: 0, height: 0 });
  const [selectedId, setSelectedId] = useState<string>();
  const [keyboard, setKeyboard] = useState(false);
  const samples = experiments.flatMap((experiment) => {
    const time = Date.parse(experiment.created_at ?? "");
    const result = experiment.result_summary;
    const score = runs ? result.succeeded : result.primary.sample_mean;
    return score != null && Number.isFinite(time) ? [{ experiment, score, time }] : [];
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

  if (!hasSamples) return <p className="dashboard-trend-empty">暂无带时间的记录。</p>;

  const first = samples[0].time;
  const last = samples[samples.length - 1].time;
  const maxRuns = Math.max(1, ...samples.map(({ experiment: { result_summary: s } }) => Math.max(s.succeeded, s.failed)));
  const yTicks = runs ? Math.min(maxRuns, 4) : 4;
  const high = runs ? Math.ceil(maxRuns / yTicks) * yTicks : Math.max(1, ...samples.map(({ score }) => score));
  const low = Math.min(0, ...samples.map(({ score }) => score));
  const left = Math.min(44, width * 0.18);
  const sameDay = dateLabel.format(first) === dateLabel.format(last);
  const showTime = width >= 410 && !sameDay && new Set(samples.map(({ time }) => dateLabel.format(time))).size < samples.length;
  const right = Math.max(left, width - (showTime ? 42 : 26));
  const top = 13;
  const bottom = Math.max(top, height - 30);
  const yAt = (value: number) => bottom - (value - low) / (high - low) * (bottom - top);
  const plot = samples.map((sample, index) => ({
    ...sample,
    x: samples.length === 1 ? (left + right) / 2 : left + index / (samples.length - 1) * (right - left),
    y: yAt(sample.score),
  }));
  const selectedIndex = plot.findIndex(({ experiment }) => experiment.id === selectedId);
  const active = plot[selectedIndex];
  const agent = active && dbAgentFromExperiment(active.experiment);
  const framework = agent ? agentDisplayName(agent.label) : "智能体未记录";
  const result = active?.experiment.result_summary;
  const coverageCount = result?.metric && result.planned > 0 ? result.valid + "/" + result.planned : "—";
  const series = [
    { key: "main", points: plot },
    ...(runs ? [{ key: "failed", points: plot.map((point) => ({ ...point, y: yAt(point.experiment.result_summary.failed) })) }] : []),
  ];
  const step = Math.max(1, Math.ceil((plot.length - 1) / Math.max(1, Math.floor((right - left) / (showTime ? 96 : 64)))));
  const labels = plot.filter((_, index) => index === plot.length - 1 || (index % step === 0 && plot.length - 1 - index >= step));
  const details = runs
    ? [["执行成功", result?.succeeded], ["执行失败", result?.failed]]
    : [["样本均分", formatScore(active?.score)], ["主评分覆盖", coverageCount]];

  function selectPointer(event: PointerEvent<HTMLDivElement>) {
    if (!width) return;
    const { x, y } = trackSpotlight(event);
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
      case "Enter":
        if (active) onOpen(active.experiment.id);
        return;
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
      <div ref={chart} className="dashboard-trend-plot console-spotlight" tabIndex={0} role="group" aria-label={runs ? "各场实验运行次数" : "样本均分趋势"}
        aria-describedby={id + "-instructions"}
        onClick={(event) => {
          if ((event.nativeEvent as globalThis.PointerEvent).pointerType === "mouse" && active) onOpen(active.experiment.id);
        }}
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
          {plot.length} 个数据点。按左右方向键查看，按 Enter 打开实验，按 Escape 关闭详情。
        </span>
        {width > 0 && height > 0 && <svg viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
          <defs>
            <linearGradient id={id + "-area"} x2="0" y2="1">
              <stop stopColor="#427cff" stopOpacity=".23" /><stop offset="1" stopColor="#427cff" stopOpacity=".015" />
            </linearGradient>
          </defs>
          {Array.from({ length: yTicks + 1 }, (_, index) => {
            const ratio = index / yTicks;
            const y = top + (bottom - top) * ratio;
            return <g key={index}><line className="dashboard-trend-grid" x1={left} x2={right} y1={y} y2={y} />
              <text x={0} y={y} dominantBaseline="central">{(high - (high - low) * ratio).toFixed(runs ? 0 : 2)}</text>
            </g>;
          })}
          {labels.map(({ experiment, x, time }) => (
            <text key={experiment.id} x={x} y={height - 6} textAnchor="middle">
              {sameDay ? pointTimeLabel.format(time).slice(-5) : showTime ? pointTimeLabel.format(time) : dateLabel.format(time)}
            </text>
          ))}
          {plot.length > 1 && <path d={`${trendPath(plot)} L ${right} ${bottom} H ${left} Z`} fill={`url(#${id}-area)`} />}
          {active && <line className="dashboard-trend-guide" x1={active.x} x2={active.x} y1={top} y2={bottom} />}
          {series.map(({ key, points }) => <g key={key} data-series={key}>
            <path className="dashboard-trend-line" d={trendPath(points)} />
            {points.map(({ experiment, x, y }) =>
              <circle className="dashboard-trend-point" key={experiment.id} cx={x} cy={y} r={4} />)}
            {active && <circle cx={active.x} cy={points[selectedIndex].y} r="10" fill="currentColor" opacity=".2" />}
          </g>)}
        </svg>}
        {active && width > 0 && (
          <div className="dashboard-trend-tip" aria-hidden="true" style={{
            left: Math.max(2, Math.min(width - 168, active.x + (active.x > width - 175 ? -174 : 13))),
            top: active.y > 96 ? active.y - 90 : Math.min(height - 85, active.y + 12),
          }}>
            <header><strong>{framework}</strong><time dateTime={new Date(active.time).toISOString()}>{pointTimeLabel.format(active.time)}</time></header>
            <dl>
              {details.map(([label, value]) => <div key={label}><dt>{label}</dt><dd className="numeric">{value}</dd></div>)}
            </dl>
          </div>
        )}
        <span className="dashboard-a11y" aria-live="polite">
          {active && keyboard && [runLabel(active.experiment), framework, ...details.map((pair) => pair.join(" "))].join("，")}
        </span>
      </div>
      <figcaption>
        <span>{runs ? "执行成功" : "样本均分"}</span>
        {runs && <span>执行失败</span>}
        <time>{sameDay ? dateLabel.format(first) : dateLabel.format(first) + " – " + dateLabel.format(last)}</time>
      </figcaption>
    </figure>
  );
}
