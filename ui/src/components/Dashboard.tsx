import { useEffect, useState, type CSSProperties } from "react";
import { getExperimentJson, type WorkspaceData } from "../api/experiments";
import { datasetVersionLabel } from "../api/generatedDatasets";
import type { ExperimentSummary } from "../api/types";
import { benchKey, benchmarkDisplayName, type Benchmark } from "../data/benchmarks";
import type { ConsolePage, Navigate } from "../navigation";
import { agentDisplayName, dbAgentFromExperiment } from "../utils/dbIdentity";
import { benchmarkGradeScore, experimentRunCount } from "../utils/eval";
import { ConsoleIcon, type ConsoleIconName } from "./ConsoleIcon";
import { HeroApparatus } from "./motion/HeroApparatus";
import { NumberTicker } from "./motion/NumberTicker";
import { runLabel } from "./TraceControls";
import { useSpotlight } from "../hooks/useSpotlight";

function CountHistory({ dates, label }: { dates: number[]; label: string }) {
  const times = dates.filter(Number.isFinite).sort((a, b) => a - b);
  if (times.length < 2 || times[0] === times[times.length - 1]) return null;
  const end = times[times.length - 1];
  const start = times[0];
  const points = times.map((time, i) => `${4 + (time - start) / (end - start) * 112},${40 - (i + 1) / times.length * 36}`);
  return <svg className="dashboard-count-history" viewBox="0 0 120 48" preserveAspectRatio="none" role="img" aria-label={label}>
    <title>{label}</title>
    <polygon points={`4,48 ${points.join(" ")} 116,48`} fill="currentColor" opacity=".12" />
    <polyline points={points.join(" ")} fill="none" stroke="currentColor" strokeWidth="1.5" />
  </svg>;
}

const dateLabel = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit" });

interface StatCardProps {
  label: string;
  value: number | string;
  detail: string;
  icon: ConsoleIconName;
  page: ConsolePage;
  history: { dates: number[]; label: string };
  navigate: Navigate;
}

function StatCard({ label, value, detail, icon, page, history, navigate }: StatCardProps) {
  const ref = useSpotlight<HTMLButtonElement>({ tilt: 2.2, radius: 260 });
  return (
    <button ref={ref} type="button" className="dashboard-card dashboard-stat spotlight" onClick={() => navigate(page)}>
      <span className={`dashboard-icon dashboard-icon--${icon}`}><ConsoleIcon name={icon} size={23} /></span>
      <span className="dashboard-stat-copy">
        <span className="dashboard-stat-label">{label}</span>
        <span className="dashboard-stat-value">
          <strong><NumberTicker value={value} /></strong>
          <small>{detail}</small>
        </span>
      </span>
      <CountHistory {...history} />
    </button>
  );
}

interface Props {
  data: WorkspaceData | null;
  experiments: ExperimentSummary[];
  benchmarks: Benchmark[];
  runnableCount: number | null;
  navigate: Navigate;
}

interface ScoredExperiment {
  experiment: ExperimentSummary;
  score: number;
}

const HERO_LINKS = [
  { page: "trace", label: "过程追踪", icon: "trace" },
  { page: "evaluation", label: "效果分析", icon: "evaluation" },
  { page: "datasets", label: "测试集构建", icon: "datasets" },
] satisfies { page: ConsolePage; label: string; icon: ConsoleIconName }[];

const WORKFLOW: { page: ConsolePage; title: string; detail: string; icon: ConsoleIconName }[] = [
  { page: "tasks", title: "选择评测任务", detail: "挑选基准与框架", icon: "target" },
  { page: "datasets", title: "准备测试集", detail: "生成和发布测试用例", icon: "tasks" },
  { page: "experiments", title: "跟踪实验", detail: "查看执行进度", icon: "experiments" },
  { page: "trace", title: "复盘轨迹", detail: "检查模型与工具调用", icon: "trace" },
  { page: "evaluation", title: "评估与分析", detail: "查看得分与成本", icon: "evaluation" },
];

function ScoreTrend({ scores }: { scores: ScoredExperiment[] }) {
  const points = scores.flatMap(({ experiment, score }) => {
    const time = Date.parse(experiment.created_at ?? "");
    return Number.isFinite(time) ? [{ id: experiment.id, time, score }] : [];
  }).sort((a, b) => a.time - b.time);
  if (!points.length) return <p className="console-empty">暂无带时间的评分记录。</p>;

  const first = points[0].time;
  const last = points[points.length - 1].time;
  const low = Math.min(0, ...points.map(({ score }) => score));
  const high = Math.max(1, ...points.map(({ score }) => score));
  const plot = points.map(({ id, time, score }) => ({
    id, score, time,
    x: first === last ? 160 : 10 + (time - first) / (last - first) * 300,
    y: 88 - (score - low) / (high - low) * 76,
  }));
  const series = plot.map(({ x, y }) => `${x},${y}`).join(" ");

  return (
    <figure className="dashboard-trend">
      <div className="dashboard-trend-scale" aria-hidden="true">
        <span>{high.toFixed(2)}</span><span>{((high + low) / 2).toFixed(2)}</span><span>{low.toFixed(2)}</span>
      </div>
      <svg viewBox="0 0 320 100" preserveAspectRatio="none" role="img" aria-label={plot.map(({ time, score }) => `${dateLabel.format(time)} 得分 ${score.toFixed(3)}`).join("，")}>
        <defs>
          <linearGradient id="dashboard-score-fill" x2="0" y2="1">
            <stop offset="0%" stopColor="#5b57d1" stopOpacity=".18" />
            <stop offset="100%" stopColor="#5b57d1" stopOpacity=".01" />
          </linearGradient>
        </defs>
        {[12, 50, 88].map((y) => <line key={y} x1="0" x2="320" y1={y} y2={y} stroke="#e3e8f2" strokeDasharray="3 3" />)}
        {plot.length > 1 && <>
          <polygon className="trend-area" points={`${plot[0].x},88 ${series} ${plot[plot.length - 1].x},88`} fill="url(#dashboard-score-fill)" />
          <polyline
            className="trend-line"
            pathLength={1}
            points={series}
            stroke="#5b57d1"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
            vectorEffect="non-scaling-stroke"
          />
        </>}
        {plot.map(({ id, x, y, score, time }, index) => (
          <circle
            className="trend-point"
            key={id}
            cx={x}
            cy={y}
            r="3.4"
            fill="#5b57d1"
            stroke="white"
            strokeWidth="1.5"
            style={{ animationDelay: `${140 + index * 55}ms` }}
          >
            <title>{dateLabel.format(time)} · {score.toFixed(3)}</title>
          </circle>
        ))}
      </svg>
      <figcaption>{first === last ? dateLabel.format(first) : `${dateLabel.format(first)} – ${dateLabel.format(last)}`}{plot.length === 1 && ` · 主评分 ${plot[0].score.toFixed(2)}`}</figcaption>
    </figure>
  );
}

export function Dashboard({ data, experiments, benchmarks, runnableCount, navigate }: Props) {
  const [grades, setGrades] = useState<{ id: string; score: number }[]>([]);
  const [scoresLoading, setScoresLoading] = useState(false);
  const [scoreError, setScoreError] = useState(false);
  const [selectedCohort, setSelectedCohort] = useState("");
  const [ringReady, setRingReady] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setRingReady(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  const recentIds = JSON.stringify(
    experiments.slice(0, 12).map((experiment) => [experiment.id, experiment.successful_run_count, experiment.failed_run_count]),
  );

  useEffect(() => {
    const recent = JSON.parse(recentIds) as [string, number | null, number | null][];
    const controller = new AbortController();
    setScoresLoading(recent.length > 0);
    setScoreError(false);
    void Promise.allSettled(recent.map(async ([id]) => {
      const records = await getExperimentJson(id, controller.signal);
      const grades = records.map(benchmarkGradeScore).filter((score) => score !== null);
      return { id, score: grades.length ? grades.reduce((a, b) => a + b, 0) / grades.length : null };
    })).then((results) => {
      if (controller.signal.aborted) return;
      setGrades(results.flatMap((result) =>
        result.status === "fulfilled" && result.value.score !== null
          ? [{ id: result.value.id, score: result.value.score }]
          : [],
      ));
      setScoreError(results.some((result) => result.status === "rejected"));
      setScoresLoading(false);
    });
    return () => controller.abort();
  }, [recentIds]);

  const scores: ScoredExperiment[] = grades.flatMap(({ id, score }) => {
    const experiment = experiments.find((item) => item.id === id);
    return experiment ? [{ experiment, score }] : [];
  });
  const benchmarkFor = (id: string) => benchmarks.find(({ experimentIds }) => experimentIds?.includes(id));
  const experimentTitle = (experiment: ExperimentSummary) => {
    const benchmark = benchmarkFor(experiment.id);
    return benchmark ? benchmarkDisplayName(benchmark) : experiment.dataset_name;
  };
  const cohort = (experiment: ExperimentSummary) => {
    const benchmark = benchmarkFor(experiment.id);
    return benchmark ? benchKey(benchmark) : `${experiment.dataset_id}/${experiment.dataset_version_id ?? ""}`;
  };
  const cohorts = new Map<string, string>();
  for (const { experiment } of scores) {
    const version = experiment.metadata?.dataset_source === "generated" && experiment.dataset_version_id;
    cohorts.set(cohort(experiment), version ? `${experimentTitle(experiment)} · ${datasetVersionLabel(version)}` : experimentTitle(experiment));
  }
  const activeCohort = cohorts.has(selectedCohort) ? selectedCohort : cohorts.keys().next().value;
  const scopedScores = scores.filter(({ experiment }) => cohort(experiment) === activeCohort);
  const average = scopedScores.length ? scopedScores.reduce((sum, { score }) => sum + score, 0) / scopedScores.length : null;
  const sampleCount = scopedScores.reduce((sum, { experiment }) => sum + experimentRunCount(experiment), 0);
  const ranking = new Map<string, { label: string; score: number; id: string }>();
  for (const { experiment, score } of scopedScores) {
    const agent = dbAgentFromExperiment(experiment);
    if (agent && !ranking.has(agent.id)) {
      ranking.set(agent.id, { label: agentDisplayName(agent.label), score, id: experiment.id });
    }
  }
  const ranked = [...ranking.values()].sort((a, b) => b.score - a.score);
  const datasetCount = data?.datasets.length ?? 0;
  const generatedCount = data?.datasets.filter(({ metadata }) => metadata?.source === "generated").length ?? 0;
  const frameworkCount = new Set(experiments.map(dbAgentFromExperiment).flatMap((agent) => agent ? [agent.id] : [])).size;
  const firstSeen = new Map<string, number>();
  for (const experiment of experiments) {
    const agent = dbAgentFromExperiment(experiment);
    const time = Date.parse(experiment.created_at ?? "");
    if (agent && Number.isFinite(time)) firstSeen.set(agent.id, Math.min(time, firstSeen.get(agent.id) ?? time));
  }
  const history = {
    tasks: { dates: benchmarks.map((item) => Number(item.year)), label: "按年份累计收录的基准" },
    experiments: { dates: data?.experiments.map((item) => Date.parse(item.created_at ?? "")) ?? [], label: "按创建时间累计的实验" },
    datasets: { dates: data?.datasets.map((item) => Date.parse(item.created_at ?? "")) ?? [], label: "按创建时间累计的测试集" },
    evaluation: { dates: [...firstSeen.values()], label: "按首次评测时间累计的框架" },
  };
  const cards: { label: string; value: number | string; detail: string; icon: ConsoleIconName; page: keyof typeof history }[] = [
    { label: "可运行基准", value: runnableCount ?? "—", detail: `共 ${benchmarks.length} 项基准`, icon: "target", page: "tasks" },
    { label: "实验记录", value: data?.experiments.length ?? "—", detail: `${experiments.length} 场已有结果`, icon: "experiments", page: "experiments" },
    { label: "测试集", value: data ? datasetCount : "—", detail: `${generatedCount} 个为生成测试集`, icon: "tasks", page: "datasets" },
    { label: "已评测框架", value: data ? frameworkCount : "—", detail: "按实验记录统计", icon: "agent", page: "evaluation" },
  ];
  const scoreMessage = !data || scoresLoading ? "正在加载评分…" : scoreError ? "暂时无法读取评分。" : "暂无评分记录。";

  return (
    <main className="dashboard" aria-label="首页">
      <section className="dashboard-hero" aria-labelledby="dashboard-title">
        <div className="dashboard-hero-copy">
          <h1 id="dashboard-title">全面、专业、可复现的<br />智能体<span>评测与诊断平台</span></h1>
          <p>从基准测试、实验轨迹到结果分析，在同一个工作台评测智能体并定位问题。</p>
          <div className="dashboard-hero-actions">
            <button type="button" className="console-primary" onClick={() => navigate("tasks")}><ConsoleIcon name="plus" size={18} />新建评测任务<ConsoleIcon name="arrow" size={17} /></button>
            <button type="button" className="console-secondary" onClick={() => navigate("datasets")}><ConsoleIcon name="tasks" size={18} />生成评测测试集</button>
          </div>
        </div>
        <HeroApparatus />
        <div className="dashboard-hero-visual">
          <div className="dashboard-hero-links" role="group" aria-label="评测快捷入口">
            {HERO_LINKS.map(({ page, label, icon }) => (
              <button type="button" key={page} onClick={() => navigate(page)}><ConsoleIcon name={icon} />{label}</button>
            ))}
          </div>
        </div>
      </section>

      <section className="dashboard-stats" aria-label="评测概览">
        {cards.map((card) => (
          <StatCard key={card.page} {...card} history={history[card.page]} navigate={navigate} />
        ))}
      </section>

      <div className="dashboard-overview">
        <section className="dashboard-card dashboard-module">
          <div className="dashboard-module-heading">
            <h2>评测趋势</h2>
            {activeCohort && <select aria-label="选择评测趋势的基准或测试集版本" value={activeCohort} onChange={(event) => setSelectedCohort(event.currentTarget.value)}>
              {[...cohorts].map(([id, title]) => <option key={id} value={id}>{title}</option>)}
            </select>}
          </div>
          {average === null ? <p className="console-empty">{scoreMessage}</p> : (
            <>
              <dl className="dashboard-score-summary">
                <div><ConsoleIcon name="target" /><dt>平均主评分</dt><dd>{average.toFixed(2)}</dd></div>
                <div><ConsoleIcon name="tasks" /><dt>有评分的实验</dt><dd>{scopedScores.length}</dd></div>
                <div><ConsoleIcon name="experiments" /><dt>执行样本</dt><dd>{sampleCount}</dd></div>
              </dl>
              <ScoreTrend scores={scopedScores} />
              {scoreError && <p className="dashboard-note">部分评分读取失败。</p>}
            </>
          )}
        </section>
        <section className="dashboard-card dashboard-module">
          <div className="dashboard-module-heading">
            <h2>最近实验</h2>
            <button type="button" className="console-link" onClick={() => navigate("experiments")}>查看全部 <ConsoleIcon name="arrow" size={15} /></button>
          </div>
          <ul className="dashboard-recent">
            {experiments.slice(0, 3).map((experiment) => {
              const agent = dbAgentFromExperiment(experiment);
              const score = scores.find((item) => item.experiment.id === experiment.id)?.score;
              const hasFailedSamples = (experiment.failed_run_count ?? 0) > 0;
              return (
                <li key={experiment.id}>
                  <button type="button" onClick={() => navigate("evaluation", experiment.id)}>
                    <span className="dashboard-icon dashboard-icon--experiments"><ConsoleIcon name="experiments" size={19} /></span>
                    <span><strong title={experimentTitle(experiment)}>{experimentTitle(experiment)}</strong><small title={`${agent ? agentDisplayName(agent.label) + " · " : ""}${runLabel(experiment)}`}>{agent ? agentDisplayName(agent.label) + " · " : ""}{runLabel(experiment)}</small></span>
                    <span className="dashboard-result-status" data-failed={hasFailedSamples}>{hasFailedSamples ? "有失败样本" : "已有结果"}</span>
                    <b>{score === undefined ? "—" : score.toFixed(2)}</b>
                  </button>
                </li>
              );
            })}
          </ul>
          {!experiments.length && <p className="console-empty">{data ? "暂无已产出结果的实验。" : "正在加载实验…"}</p>}
        </section>
        <section className="dashboard-card dashboard-module">
          <div className="dashboard-module-heading"><h2>框架表现</h2></div>
          {activeCohort && <p className="dashboard-module-caption">{cohorts.get(activeCohort)} · 各框架最近得分</p>}
          <ol className="dashboard-ranking">
            {ranked.map(({ id, label, score }, index) => (
              <li key={id}>
                <button type="button" onClick={() => navigate("evaluation", id)}>
                  <span className="dashboard-rank">{index + 1}</span>
                  <span><strong title={label}>{label}</strong><span className="dashboard-ranking-track"><i style={{ width: `${Math.max(0, score) / Math.max(1, ranked[0].score) * 100}%` }} /></span></span>
                  <b>{score.toFixed(2)}</b>
                </button>
              </li>
            ))}
          </ol>
          {!ranked.length && <p className="console-empty">{scores.length ? "暂无可比较的框架记录。" : scoreMessage}</p>}
        </section>
      </div>

      <div className="dashboard-bottom">
        <section className="dashboard-card dashboard-module">
          <div className="dashboard-module-heading">
            <h2>测试集构成</h2>
            <button type="button" className="console-link" onClick={() => navigate("datasets")}>管理 <ConsoleIcon name="arrow" size={15} /></button>
          </div>
          <div className="dashboard-dataset-summary">
            <div
              className="dashboard-ring"
              style={datasetCount ? {
                background: "conic-gradient(#25bfcf var(--donut), #9d91ed 0)",
                "--donut": `${ringReady ? generatedCount / datasetCount * 100 : 0}%`,
              } as CSSProperties : undefined}
            >
              <span><strong>{data ? datasetCount : "—"}</strong><small>测试集</small></span>
            </div>
            <dl>
              {[{ label: "生成测试集", count: generatedCount }, { label: "其他测试集", count: datasetCount - generatedCount }].map(({ label, count }) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{data ? count : "—"}</dd>
                  <dd className="dashboard-dataset-percent">{datasetCount ? `${(count / datasetCount * 100).toFixed(1)}%` : "—"}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>
        <section className="dashboard-card dashboard-module dashboard-flow">
          <div className="dashboard-module-heading"><h2>评测工作流程</h2></div>
          <ol>
            {WORKFLOW.map(({ page, title, detail, icon }) => (
              <li key={page}>
                <button type="button" onClick={() => navigate(page)}>
                  <ConsoleIcon name={icon} size={23} /><strong>{title}</strong><small>{detail}</small>
                </button>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </main>
  );
}
