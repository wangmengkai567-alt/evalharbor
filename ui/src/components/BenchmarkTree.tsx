import { benchExperiments, benchmarkDisplayName, normKey, benchKey, CATS, CAPS, type Benchmark } from "../data/benchmarks";
import type { AgentInfo, ExperimentSummary } from "../api/types";
import { benchDefaultSelection } from "../utils/eval";
import { Fragment, useState, useMemo } from "react";

const YEARS = ["2020", "2021", "2022", "2023", "2024", "2025", "2026"];

const DIFF_LABEL: Record<string, [string, string]> = {
  found: ["基础", "#8e8e93"],
  med: ["中等", "#2bc0a8"],
  hard: ["困难", "#ff9f0a"],
  front: ["前沿", "#ff375f"],
};

const TREE_FACES = [
  { title: "领域 × 年份", cols: CATS, colOf: (b: Benchmark) => b.cat },
  { title: "能力 × 年份", cols: CAPS, colOf: (b: Benchmark) => b.dim },
] as const;

interface Props {
  benchmarks: Benchmark[];
  experiments: ExperimentSummary[];
  selectedKey: string | null;
  runnableBenchmarks: ReadonlySet<string>;
  onStartBenchmark: (key: string) => void;
  onSelect: (b: Benchmark, exp: ExperimentSummary, agent: AgentInfo | null) => void;
}

function BenchGrid({
  face,
  benchmarks,
  years,
  experiments,
  selectedKey,
  runnableBenchmarks,
  onStartBenchmark,
  onSelect,
}: {
  face: (typeof TREE_FACES)[number];
  benchmarks: Benchmark[];
  years: string[];
  experiments: ExperimentSummary[];
  selectedKey: string | null;
  runnableBenchmarks: Props["runnableBenchmarks"];
  onStartBenchmark: Props["onStartBenchmark"];
  onSelect: Props["onSelect"];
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
                  const exps = benchExperiments(b, experiments);
                  const key = normKey(benchKey(b));
                  const runnable = runnableBenchmarks.has(benchKey(b));
                  return (
                    <button
                      key={key}
                      type="button"
                      className={`bench-chip d-${b.diff}${exps.length ? " avail" : ""}${runnable ? " run-ready" : ""}${selectedKey === key ? " sel" : ""}`}
                      title={exps.length ? `${b.name} · ${exps.length} 次实验` : `${b.name} · 暂无结果`}
                      disabled={!exps.length && !runnable}
                      onClick={() => {
                        if (runnable) {
                          onStartBenchmark(benchKey(b));
                          return;
                        }
                        const sel = benchDefaultSelection(b, experiments);
                        if (sel) onSelect(sel.b, sel.exp, sel.agent);
                      }}
                    >
                      <span className="bench-name">{benchmarkDisplayName(b)}</span>
                      {runnable && !exps.length ? <span className="bench-run-availability">可运行 · 暂无实验</span> : null}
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
  onStartBenchmark,
  onSelect,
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
        <div className="cube-static" aria-hidden={Boolean(spin)}>
          <BenchGrid
            face={TREE_FACES[faceIdx]}
            benchmarks={benchmarks}
            years={years}
            experiments={experiments}
            selectedKey={selectedKey}
            runnableBenchmarks={runnableBenchmarks}
            onStartBenchmark={onStartBenchmark}
            onSelect={onSelect}
          />
        </div>
        {spin ? (
          <div
            key={spin.key}
            className="cube-anim"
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
                onStartBenchmark={onStartBenchmark}
                onSelect={onSelect}
              />
              </div>
          ))}
          </div>
        ) : null}
      </div>
    </>
  );
}

export function BenchmarkTree({ benchmarks, experiments, selectedKey, runnableBenchmarks, onStartBenchmark, onSelect }: Props) {
  const linked = benchmarks.filter((b) => benchExperiments(b, experiments).length).map((b) => b.name);

  return (
    <article className="panel bench">
      <div className="panel-inner">
        <p className="kicker">任务</p>
        <h2 className="bench-title">智能体基准测试</h2>
        <p className="muted" style={{ margin: "-4px 0 4px", fontSize: 12 }}>
          {experiments.length} 场实验已有结果 · 覆盖 {linked.length}/23 项基准测试
        </p>
        <CubeScene
          benchmarks={benchmarks}
          experiments={experiments}
          selectedKey={selectedKey}
          runnableBenchmarks={runnableBenchmarks}
          onStartBenchmark={onStartBenchmark}
          onSelect={onSelect}
        />
        <div className="bench-legend">
          {Object.values(DIFF_LABEL).map(([label, color]) => (
            <span key={label}>
              <i style={{ background: color }} />
              {label}
            </span>
          ))}
          <span>
            <i className="bench-unavailable-key" />
            暂无结果
          </span>
        </div>
      </div>
    </article>
  );
}
