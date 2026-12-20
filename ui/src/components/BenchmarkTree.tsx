import { benchExperiments, benchmarkDisplayName, normKey, benchKey, CATS, CAPS, type Benchmark } from "../data/benchmarks";
import type { ExperimentSummary } from "../api/types";
import { useEffect, useState, useMemo, type CSSProperties } from "react";
import { useReducedMotion } from "../hooks/useReducedMotion";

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
      <div className="bench-grid" style={{ "--bench-columns": face.cols.length } as CSSProperties}>
        <div className="bench-grid-heading">
          <span />
          {face.cols.map((category) => <div key={category} className="bench-cat">{category}</div>)}
        </div>
        {years.map((year) => (
          <section key={year} className="bench-year-group">
            <h3 className="bench-year numeric">{year} 年</h3>
            {face.cols.map((category, column) => {
              const entries = benchmarks.filter((benchmark) => face.colOf(benchmark) === column && benchmark.year === year);
              return <div key={category} className="bench-cell">
                {entries.length > 0 && <h4 className="bench-group-label">{category}</h4>}
                {entries.map((benchmark) => {
                  const experimentCount = benchExperiments(benchmark, experiments).length;
                  const id = benchKey(benchmark);
                  const runnable = runnableBenchmarks?.has(id);
                  return (
                    <button key={id} type="button"
                      className={`bench-chip d-${benchmark.diff}${selectedKey === normKey(id) ? " sel" : ""}`}
                      aria-haspopup="dialog"
                      onClick={() => onOpenBenchmark(id)}>
                      <span className="bench-name">{benchmarkDisplayName(benchmark)}</span>
                      <span className="bench-run-availability">
                        <span>{runnableBenchmarks ? (runnable ? "可运行" : "暂未开放运行") : "状态待确认"}</span>
                        <span><span className="numeric">{experimentCount}</span> 次实验</span>
                      </span>
                      {benchmark.date && <span className="bench-date">{benchmark.date}</span>}
                    </button>
                  );
                })}
              </div>;
            })}
          </section>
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
  const [spin, setSpin] = useState<{ from: number; to: number } | null>(null);
  const reduced = useReducedMotion();
  useEffect(() => {
    if (reduced) setSpin(null);
  }, [reduced]);
  const years = useMemo(() => {
    const dynamic = [...new Set(benchmarks.map((b) => b.year).filter(Boolean))].sort();
    return dynamic.length ? dynamic : YEARS;
  }, [benchmarks]);

  const flip = () => {
    if (spin) return;
    const next = (faceIdx + 1) % TREE_FACES.length;
    if (!reduced && !window.matchMedia("(max-width: 820px)").matches) setSpin({ from: faceIdx, to: next });
    setFaceIdx(next);
  };

  return (
    <>
      <div className="cube-ctrl">
        <span className="cube-face-title" role="status">{TREE_FACES[faceIdx].title}</span>
        <button type="button" className="console-secondary cube-flip" onClick={flip}>
          {faceIdx === 0 ? "切换到按能力" : "切换到按领域"}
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
            className="cube-anim"
            inert
            aria-hidden="true"
            onAnimationEnd={(e) => {
              if (e.currentTarget === e.target) setSpin(null);
            }}
          >
            {[spin.from, spin.to].map((idx, i) => (
              <div key={idx} className={`cube-anim-face ${i === 0 ? "front" : "next"}`}>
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
        <h2 className="bench-title">基准年份分布</h2>
        <p className="bench-coverage">
          <span><span className="numeric">{experiments.length}</span> 场实验已有结果</span>
          <span>覆盖 <span className="numeric">{linkedCount}/{benchmarks.length}</span> 项基准</span>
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
