import { benchExperiments, benchmarkDisplayName, normKey, benchKey, CATS, CAPS, type Benchmark } from "../data/benchmarks";
import type { ExperimentSummary } from "../api/types";
import { Fragment, useState, useMemo } from "react";

const YEARS = ["2020", "2021", "2022", "2023", "2024", "2025", "2026"];

const DIFF_LABEL: Record<string, [string, string]> = {
  found: ["基础", "color-mix(in srgb, var(--control-border) 10%, var(--card))"],
  med: ["中等", "color-mix(in srgb, var(--control-border) 18%, var(--card))"],
  hard: ["困难", "color-mix(in srgb, var(--control-border) 26%, var(--card))"],
  front: ["前沿", "color-mix(in srgb, var(--control-border) 34%, var(--card))"],
};

const TREE_FACES = [
  { title: "领域 × 年份", cols: CATS, colOf: (b: Benchmark) => b.cat },
  { title: "能力 × 年份", cols: CAPS, colOf: (b: Benchmark) => b.dim },
] as const;

interface Props {
  benchmarks: Benchmark[];
  experiments: ExperimentSummary[];
  selectedKey: string | null;
  runnableBenchmarks: ReadonlySet<string> | null;
  onOpenBenchmark: (key: string) => void;
}

function BenchGrid({
  face,
  benchmarks,
  years,
  experiments,
  selectedKey,
  runnableBenchmarks,
  onOpenBenchmark,
}: {
  face: (typeof TREE_FACES)[number];
  benchmarks: Benchmark[];
  years: string[];
  experiments: ExperimentSummary[];
  selectedKey: string | null;
  runnableBenchmarks: Props["runnableBenchmarks"];
  onOpenBenchmark: Props["onOpenBenchmark"];
}) {
  return (
    <div className="bench-wrap">
      <div
        className="bench-grid"
        style={{ gridTemplateColumns: `44px repeat(${face.cols.length}, minmax(120px, 1fr))` }}
      >
        <div />
        {face.cols.map((c) => (
          <div key={c} className="bench-cat">
            {c}
          </div>
        ))}
        {years.map((y) => (
          <Fragment key={y}>
            <div className="bench-year">{y}</div>
            {face.cols.map((_, ci) => (
              <div key={`${y}-${ci}`} className="bench-cell">
                {benchmarks.filter((b) => face.colOf(b) === ci && b.year === y).map((b) => {
                  const experimentCount = benchExperiments(b, experiments).length;
                  const benchmarkId = benchKey(b);
                  const key = normKey(benchmarkId);
                  const runnable = runnableBenchmarks?.has(benchmarkId);
                  return (
                    <button
                      key={key}
                      type="button"
                      className={`bench-chip d-${b.diff}${experimentCount ? " avail" : ""}${selectedKey === key ? " sel" : ""}`}
                      aria-haspopup="dialog"
                      onClick={() => onOpenBenchmark(benchmarkId)}
                    >
                      <span className="bench-name">{benchmarkDisplayName(b)}</span>
                      <span className="bench-run-availability">
                        {runnableBenchmarks ? (runnable ? "可运行 · " : "暂未开放运行 · ") : "状态待确认 · "}
                        {experimentCount ? `${experimentCount} 次实验` : "暂无实验"}
                      </span>
                      {b.date ? <span className="bench-date">{b.date}</span> : null}
                    </button>
                  );
                })}
              </div>
            ))}
          </Fragment>
        ))}
      </div>
    </div>
  );
}

function CubeScene({
  benchmarks,
  experiments,
  selectedKey,
  runnableBenchmarks,
  onOpenBenchmark,
}: Props) {
  const [faceIdx, setFaceIdx] = useState(0);
  const [spin, setSpin] = useState<{ from: number; to: number; key: number } | null>(null);
  const years = useMemo(() => {
    const dynamic = [...new Set(benchmarks.map((b) => b.year).filter(Boolean))].sort();
    return dynamic.length ? dynamic : YEARS;
  }, [benchmarks]);

  const flip = () => {
    if (spin) return;
    const next = (faceIdx + 1) % TREE_FACES.length;
    setSpin({ from: faceIdx, to: next, key: Date.now() });
    setFaceIdx(next);
  };

  return (
    <>
      <div className="cube-ctrl">
        <span className="cube-face-title">{TREE_FACES[faceIdx].title}</span>
        <button type="button" className="cube-flip" onClick={flip}>
          切换视图 ↻
        </button>
      </div>
      <div className={`cube-scene${spin ? " is-spinning" : ""}`}>
        <div className="cube-static" inert={Boolean(spin)}>
          <BenchGrid
            face={TREE_FACES[faceIdx]}
            benchmarks={benchmarks}
            years={years}
            experiments={experiments}
            selectedKey={selectedKey}
            runnableBenchmarks={runnableBenchmarks}
            onOpenBenchmark={onOpenBenchmark}
          />
        </div>
        {spin ? (
          <div
            key={spin.key}
            className="cube-anim"
            inert
            aria-hidden="true"
            onAnimationEnd={(e) => {
              if (e.currentTarget === e.target) setSpin(null);
            }}
          >
            {[spin.from, spin.to].map((idx, i) => (
              <div key={`${spin.key}-${idx}-${i}`} className={`cube-anim-face ${i === 0 ? "front" : "next"}`}>
              <BenchGrid
                face={TREE_FACES[idx]}
                benchmarks={benchmarks}
                years={years}
                experiments={experiments}
                selectedKey={selectedKey}
                runnableBenchmarks={runnableBenchmarks}
                onOpenBenchmark={onOpenBenchmark}
              />
              </div>
          ))}
          </div>
        ) : null}
      </div>
    </>
  );
}

export function BenchmarkTree({ benchmarks, experiments, selectedKey, runnableBenchmarks, onOpenBenchmark }: Props) {
  const linkedCount = benchmarks.filter((b) => benchExperiments(b, experiments).length > 0).length;

  return (
    <article className="panel bench">
      <div className="panel-inner">
        <p className="kicker">任务</p>
        <h2 className="bench-title">智能体基准测试</h2>
        <p className="muted" style={{ margin: "-4px 0 4px", fontSize: 12 }}>
          {experiments.length} 场实验已有结果 · 覆盖 {linkedCount}/{benchmarks.length} 项基准测试
        </p>
        <CubeScene
          benchmarks={benchmarks}
          experiments={experiments}
          selectedKey={selectedKey}
          runnableBenchmarks={runnableBenchmarks}
          onOpenBenchmark={onOpenBenchmark}
        />
        <div className="bench-legend">
          {Object.values(DIFF_LABEL).map(([label, color]) => (
            <span key={label}>
              <i style={{ background: color }} />
              {label}
            </span>
          ))}
        </div>
      </div>
    </article>
  );
}
