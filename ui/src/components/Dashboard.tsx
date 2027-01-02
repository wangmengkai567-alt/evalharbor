import { useState } from "react";
import type { WorkspaceData } from "../api/experiments";
import { benchmarkRunLabel, isBenchmarkRunActive, type BenchmarkRun } from "../api/benchmarkRuns";
import { datasetVersionLabel } from "../api/generatedDatasets";
import type { ExperimentSummary } from "../api/types";
import { benchKey, benchmarkDisplayName, type Benchmark } from "../data/benchmarks";
import type { ConsolePage, Navigate } from "../navigation";
import { agentDisplayName, dbAgentFromExperiment } from "../utils/dbIdentity";
import { coverage, experimentRunCount, formatScore, graderLabel, resultDescription } from "../utils/eval";
import { ConsoleIcon, type ConsoleIconName } from "./ConsoleIcon";
import { DashboardScoreTrend, type ScoredExperiment } from "./DashboardScoreTrend";
import { Harbor } from "./Harbor";
import { NumberTicker } from "./motion/NumberTicker";
import { runLabel } from "./TraceControls";

const recentTime = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
});

interface StatCardProps {
  label: string;
  value: number | null;
  detail: string;
  icon: ConsoleIconName;
  page: ConsolePage;
  shareLabel: string;
  part: number | null;
  total: number | null;
  navigate: Navigate;
}

function StatCard({ label, value, detail, icon, page, shareLabel, part, total, navigate }: StatCardProps) {
  const percent = part != null && total != null && total > 0 ? 100 * part / total : null;
  return (
    <button type="button" className="dashboard-card dashboard-stat" data-stat={icon} onClick={() => navigate(page)}>
      <span className="dashboard-stat-icon"><ConsoleIcon name={icon} size={22} /></span>
      <span className="dashboard-stat-label">{label}</span>
      <strong><NumberTicker value={value ?? "—"} /></strong>
      <ConsoleIcon name="next" size={16} />
      <span className="dashboard-stat-info">
        <small>{detail}</small>
        {percent != null && <b title={shareLabel + " " + part + "/" + total}>{percent.toFixed(0)}%</b>}
      </span>
      {percent != null && <span className="console-meter" role="meter" aria-label={shareLabel} aria-valuenow={Math.round(percent)}>
        <i style={{ width: percent + "%" }} />
      </span>}
    </button>
  );
}

interface Props {
  data: WorkspaceData | null;
  experiments: ExperimentSummary[];
  benchmarks: Benchmark[];
  runnableOptions: Record<string, string[]> | null;
  runs: BenchmarkRun[];
  loading: boolean;
  navigate: Navigate;
}

const WORKFLOW: { page: ConsolePage; title: string; icon: ConsoleIconName }[] = [
  { page: "tasks", title: "选择评测任务", icon: "target" },
  { page: "datasets", title: "准备测试集", icon: "datasets" },
  { page: "experiments", title: "跟踪实验", icon: "experiments" },
  { page: "trace", title: "复盘轨迹", icon: "trace" },
  { page: "evaluation", title: "评估与分析", icon: "evaluation" },
];

function cohortKey(experiment: ExperimentSummary) {
  const s = experiment.result_summary;
  const version = s.grading_version ?? (s.recorded_versions.length === 1 && s.recorded_versions[0]);
  if (!experiment.dataset_version_id || !version) return experiment.id;
  return JSON.stringify([experiment.dataset_id, experiment.dataset_version_id, s.snapshot,
    experiment.repetitions, s.metric, version, experiment.metadata?.judge_model]);
}

export function Dashboard({ data, experiments, benchmarks, runnableOptions, runs, loading, navigate }: Props) {
  const [mode, setMode] = useState<"runs" | "scores">("runs");
  const [limit, setLimit] = useState(12);
  const [selectedCohort, setSelectedCohort] = useState("");
  const latest = experiments.slice(0, limit);
  const scores: ScoredExperiment[] = latest.flatMap((experiment) => {
    const score = experiment.result_summary.primary.sample_mean;
    return score != null && Number.isFinite(score) ? [{ experiment, score }] : [];
  });
  const experimentTitle = (experiment: ExperimentSummary) => {
    const benchmark = benchmarks.find(({ experimentIds }) => experimentIds?.includes(experiment.id));
    return benchmark ? benchmarkDisplayName(benchmark) : experiment.dataset_name;
  };
  const cohorts = new Map<string, { title: string; label: string }>();
  for (const { experiment } of scores) {
    const key = cohortKey(experiment);
    if (cohorts.has(key)) continue;
    const version = experiment.dataset_version_id;
    const s = experiment.result_summary;
    const title = [experimentTitle(experiment), version ? datasetVersionLabel(version) : "数据版本未知"].join(" · ");
    const label = [title, `${s.example_count} 样本 × ${experiment.repetitions} 次`, graderLabel(s),
      experiment.metadata?.judge_model, "组内最新 " + runLabel(experiment)].filter(Boolean).join(" · ");
    cohorts.set(key, { title, label });
  }
  const activeCohort = cohorts.has(selectedCohort) ? selectedCohort : cohorts.keys().next().value;
  const activeGroup = activeCohort ? cohorts.get(activeCohort) : undefined;
  const scopedScores = scores.filter(({ experiment }) => cohortKey(experiment) === activeCohort);
  const average = scopedScores.length ? scopedScores.reduce((sum, { score }) => sum + score, 0) / scopedScores.length : null;
  const covered = scopedScores.reduce((sum, { experiment }) => sum + experiment.result_summary.valid, 0);
  const planned = scopedScores.reduce((sum, { experiment }) => sum + experiment.result_summary.planned, 0);
  const ranking = new Map<string, ScoredExperiment & { label: string }>();
  for (const { experiment, score } of scopedScores) {
    const agent = dbAgentFromExperiment(experiment);
    if (agent && !ranking.has(agent.id)) {
      ranking.set(agent.id, { label: agentDisplayName(agent.label), score, experiment });
    }
  }
  const ranked = [...ranking.values()].sort((a, b) => b.score - a.score);

  const runnableCount = runnableOptions
    ? benchmarks.filter((benchmark) => Boolean(runnableOptions[benchKey(benchmark)]?.length)).length
    : null;
  const recorded = data?.experiments.filter((experiment) => experimentRunCount(experiment) > 0);
  const usedDatasetIds = new Set(recorded?.map(({ dataset_id }) => dataset_id));
  const usedDatasetCount = data?.datasets.filter(({ id }) => usedDatasetIds.has(id)).length ?? null;
  const datasetCount = data?.datasets.length ?? null;
  const generatedCount = data?.datasets.filter(({ metadata }) => metadata?.source === "generated").length ?? null;
  const otherCount = datasetCount != null && generatedCount != null ? datasetCount - generatedCount : null;
  const generatedShare = datasetCount && generatedCount != null ? 100 * generatedCount / datasetCount : 0;
  const frameworkIds = experiments.flatMap((experiment) => {
    const agent = dbAgentFromExperiment(experiment);
    return agent ? [agent.id] : [];
  });
  const frameworkCount = data ? new Set(frameworkIds).size : null;
  const experimentCount = data?.experiments.length ?? null;
  const pending = loading ? "加载中…" : "数据不可用";
  const cards: Omit<StatCardProps, "navigate">[] = [
    {
      label: "可运行基准", value: runnableCount, detail: "共 " + benchmarks.length + " 项基准", icon: "target", page: "tasks",
      shareLabel: "可运行占比", part: runnableCount, total: benchmarks.length,
    },
    {
      label: "实验记录", value: experimentCount, detail: recorded ? recorded.length + " 场有运行记录" : pending,
      icon: "experiments", page: "experiments", shareLabel: "已有记录占比", part: recorded?.length ?? null, total: experimentCount,
    },
    {
      label: "测试集", value: datasetCount, detail: usedDatasetCount == null ? pending : usedDatasetCount + " 个已用于实验",
      icon: "datasets", page: "datasets", shareLabel: "实验使用占比", part: usedDatasetCount, total: datasetCount,
    },
    {
      label: "已评测智能体", value: frameworkCount, detail: data ? frameworkIds.length + " 场有智能体信息" : pending,
      icon: "agent", page: "evaluation", shareLabel: "智能体信息覆盖率", part: data ? frameworkIds.length : null, total: experiments.length,
    },
  ];
  const recent = data?.experiments.slice(0, 3) ?? [];

  return (
    <main className="dashboard" aria-label="首页">
      <header className="dashboard-hero">
        <Harbor />
        <h1>评测工作台</h1>
        <div className="dashboard-actions">
          <button type="button" className="console-primary" onClick={() => navigate("tasks")}>
            <ConsoleIcon name="plus" size={18} />新建评测任务
          </button>
          <button type="button" className="console-secondary" onClick={() => navigate("datasets")}>
            <ConsoleIcon name="agent" size={18} />智能体评测
          </button>
        </div>
      </header>

      <section className="dashboard-stats" aria-label="评测概览">
        {cards.map((card) => <StatCard key={card.page} {...card} navigate={navigate} />)}
      </section>

      <div className="dashboard-overview">
        <section className="dashboard-card dashboard-module dashboard-trend-card" aria-labelledby="dashboard-trend-title">
          <div className="dashboard-module-heading">
            <h2 id="dashboard-trend-title">评测趋势</h2>
            <div className="dashboard-switch" role="group" aria-label="趋势指标">
              <button type="button" aria-pressed={mode === "runs"} onClick={() => setMode("runs")}>运行次数</button>
              <button type="button" aria-pressed={mode === "scores"} onClick={() => setMode("scores")}>主评分</button>
            </div>
            <select value={limit} aria-label="趋势实验范围" onChange={(event) => setLimit(Number(event.target.value))}>
              {[6, 12, 24].map((n) => <option key={n} value={n}>最近 {n} 场</option>)}
            </select>
          </div>
          {mode === "scores" && activeGroup && <div className="dashboard-cohort">
            <select aria-label="选择评测组" title={activeGroup.label}
              value={activeCohort} onChange={(event) => setSelectedCohort(event.currentTarget.value)}>
              {[...cohorts].map(([id, group]) => <option key={id} value={id}>{group.label}</option>)}
            </select>
          </div>}
          {mode === "scores" && average != null && (
            <dl className="dashboard-score-summary numeric">
              <div><dt>实验等权均分</dt><dd>{formatScore(average)}</dd></div>
              <div><dt>有评分的实验</dt><dd>{scopedScores.length}</dd></div>
              <div><dt>主评分覆盖</dt><dd title={coverage(covered, planned)}>{planned > 0 ? covered + "/" + planned : "—"}</dd></div>
            </dl>
          )}
          {latest.length > 0 && (mode === "runs" || average != null) ? (
            <DashboardScoreTrend key={mode === "scores" ? activeCohort : mode}
              mode={mode} samples={mode === "scores" ? scopedScores.map(({ experiment }) => experiment) : latest}
              onOpen={(id) => navigate("evaluation", id)} />
          ) : (
            <div className="dashboard-trend-empty" role="status">
              <ConsoleIcon name="trend" size={36} />
              {loading ? "正在加载实验…" : !data ? "无法加载趋势" : latest.length
                ? `最近 ${limit} 场有运行记录的实验中暂无有效主评分。` : "运行评测后，可在这里查看实验趋势。"}
              {!loading && data && <button type="button" className="console-link"
                onClick={() => navigate(latest.length ? "experiments" : "tasks")}>
                {latest.length ? "查看实验记录" : "选择评测任务"} <ConsoleIcon name="arrow" size={15} />
              </button>}
            </div>
          )}
          {mode === "scores" && activeGroup && <p className="dashboard-trend-note" title={activeGroup.label}>
            {activeGroup.title} · 同组实验的评分覆盖范围可能不同
          </p>}
        </section>

        {mode === "scores" && ranked.length > 0 ? (
          <section className="dashboard-card dashboard-module dashboard-rank-card" aria-labelledby="dashboard-rank-title">
            <div className="dashboard-module-heading"><h2 id="dashboard-rank-title">智能体表现</h2></div>
            <p className="dashboard-module-caption">同组各智能体最新有效实验</p>
            <div className="dashboard-ranking-head" aria-hidden="true"><span>智能体</span><span>样本均分 / 主评分覆盖</span></div>
            <ol className="dashboard-ranking">
              {ranked.map(({ experiment, label, score }, index) => (
                <li key={experiment.id}>
                  <button type="button" title={resultDescription(experiment)} onClick={() => navigate("evaluation", experiment.id)}>
                    <span className="dashboard-rank numeric">{index + 1}</span>
                    <span className="dashboard-ranking-name"><strong>{label}</strong>
                      <span className="console-meter" aria-hidden="true"><i style={{ width: Math.max(0, score) / Math.max(1, ranked[0].score) * 100 + "%" }} /></span>
                    </span>
                    <b className="numeric">{formatScore(score)}<small>{coverage(experiment.result_summary.valid, experiment.result_summary.planned)}</small></b>
                  </button>
                </li>
              ))}
            </ol>
          </section>
        ) : (
          <section className="dashboard-card dashboard-module dashboard-datasets" aria-labelledby="dashboard-dataset-title">
            <div className="dashboard-module-heading">
              <h2 id="dashboard-dataset-title">测试集构成</h2>
              <button type="button" className="console-link" onClick={() => navigate("datasets")}>管理 <ConsoleIcon name="arrow" size={15} /></button>
            </div>
            <div className="dashboard-composition">
              <div className="dashboard-donut">
                <svg viewBox="0 0 120 120" aria-hidden="true">
                  <circle cx="60" cy="60" r="50" className={datasetCount ? "dataset-other" : "dataset-none"} />
                  {generatedShare > 0 && <circle cx="60" cy="60" r="50" className="dataset-generated"
                    pathLength="100" strokeDasharray={generatedShare + " 100"} />}
                </svg>
                <strong>{datasetCount ?? "—"}</strong>
                <small>测试集总数</small>
              </div>
              <dl className="dashboard-dataset-summary">
                <div><dt>生成测试集</dt><dd>{generatedCount ?? "—"}</dd></div>
                <div><dt>其他测试集</dt><dd>{otherCount ?? "—"}</dd></div>
              </dl>
            </div>
          </section>
        )}
      </div>

      <section className="dashboard-card dashboard-recent" aria-labelledby="recent-experiments-title">
        <div className="dashboard-module-heading">
          <h2 id="recent-experiments-title">最近实验</h2>
          {recent.length > 0 && <button type="button" className="console-link" onClick={() => navigate("experiments")}>
            查看全部 <ConsoleIcon name="arrow" size={15} />
          </button>}
        </div>
        {recent.length > 0 ? (
          <div className="dashboard-table-scroll" role="region" aria-label="最近实验表格" tabIndex={0}>
            <table aria-labelledby="recent-experiments-title">
              <thead><tr><th scope="col">基准 / 版本</th><th scope="col">智能体</th><th scope="col">运行结果</th><th scope="col">主评分覆盖</th><th scope="col">样本均分</th><th scope="col">记录时间</th><th scope="col" aria-label="详情" /></tr></thead>
              <tbody>
                {recent.map((experiment) => {
                  const agent = dbAgentFromExperiment(experiment);
                  const s = experiment.result_summary;
                  const version = experiment.dataset_version_id;
                  const running = runs.find((run) => run.experiment_id === experiment.id && isBenchmarkRunActive(run));
                  const tone = running ? "running" : !s.planned ? "empty" : s.failed === s.planned ? "failed" : s.succeeded < s.planned || s.failed > 0 ? "partial" : "complete";
                  const time = Date.parse(experiment.created_at ?? "");
                  return (
                    <tr key={experiment.id}>
                      <th scope="row"><span className="dashboard-experiment-title">
                        <ConsoleIcon name="experiments" size={16} /><strong>{experimentTitle(experiment)}</strong>
                        {version && <span className="dashboard-recent-version numeric">{datasetVersionLabel(version)}</span>}
                      </span></th>
                      <td>{agent ? agentDisplayName(agent.label) : "—"}</td>
                      <td><span className="dashboard-result-status" data-tone={tone}>
                        {running ? benchmarkRunLabel(running) : s.planned > 0 ? "成功 " + coverage(s.succeeded, s.planned) : "暂无运行结果"}
                      </span></td>
                      <td data-title="主评分覆盖" className="numeric">{coverage(s.metric ? s.valid : null, s.planned)}</td>
                      <td data-title="样本均分" className="numeric dashboard-recent-score">{formatScore(s.primary.sample_mean)}</td>
                      <td className="numeric">{Number.isFinite(time) ? <time dateTime={new Date(time).toISOString()}>{recentTime.format(time)}</time> : "—"}</td>
                      <td><button type="button" className="dashboard-recent-open"
                        aria-label={"查看 " + experimentTitle(experiment) + " " + runLabel(experiment)}
                        title={resultDescription(experiment)} onClick={() => navigate("evaluation", experiment.id)}><ConsoleIcon name="arrow" size={16} /></button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : loading ? <p className="console-empty" role="status">正在加载实验…</p> : data ? (
          <p className="console-empty">暂无实验。 <button type="button" className="console-link" onClick={() => navigate("tasks")}>运行首次评测</button></p>
        ) : <p className="console-empty">暂无可显示的实验记录。</p>}
      </section>

      <section className="dashboard-card dashboard-module dashboard-flow" aria-labelledby="dashboard-flow-title">
        <div className="dashboard-module-heading"><h2 id="dashboard-flow-title">评测工作流程</h2></div>
        <ol>
          {WORKFLOW.map(({ page, title, icon }) => (
            <li key={page}><button type="button" onClick={() => navigate(page)}>
              <ConsoleIcon name={icon} size={16} />{title}<ConsoleIcon name="arrow" size={13} />
            </button></li>
          ))}
        </ol>
      </section>
    </main>
  );
}
