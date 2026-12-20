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
    <button type="button" className="dashboard-stat" onClick={() => navigate(page)}>
      <span className="dashboard-stat-label"><ConsoleIcon name={icon} size={16} />{label}</span>
      <span className="dashboard-stat-copy">
        <strong className="numeric"><NumberTicker value={value ?? "—"} /></strong>
        <small>{detail}</small>
      </span>
      <span className="dashboard-share">
        <span className="dashboard-share-label">
          {shareLabel}
          <b className="numeric" title={percent == null ? undefined : String(part) + "/" + String(total)}>
            {percent == null ? "—" : percent.toFixed(0) + "%"}
          </b>
        </span>
        {percent != null && <span className="console-meter" aria-hidden="true"><i style={{ width: percent + "%" }} /></span>}
      </span>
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
  const [selectedCohort, setSelectedCohort] = useState("");
  const scores: ScoredExperiment[] = experiments.slice(0, 12).flatMap((experiment) => {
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
  const generatedShare = datasetCount && generatedCount != null ? 100 * generatedCount / datasetCount : null;
  const frameworks = new Set(experiments.flatMap((experiment) => {
    const agent = dbAgentFromExperiment(experiment);
    return agent ? [agent.id] : [];
  }));
  const frameworkCount = data ? frameworks.size : null;
  const experimentCount = data?.experiments.length ?? null;
  const cards: Omit<StatCardProps, "navigate">[] = [
    {
      label: "可运行基准", value: runnableCount, detail: "共 " + benchmarks.length + " 项基准", icon: "target", page: "tasks",
      shareLabel: "可运行占比", part: runnableCount, total: benchmarks.length,
    },
    {
      label: "实验记录", value: experimentCount, detail: recorded ? recorded.length + " 场已有运行记录" : "运行记录待加载",
      icon: "experiments", page: "experiments", shareLabel: "已有记录占比", part: recorded?.length ?? null, total: experimentCount,
    },
    {
      label: "测试集", value: datasetCount, detail: usedDatasetCount == null ? "实验使用情况待加载" : usedDatasetCount + " 个已用于实验",
      icon: "datasets", page: "datasets", shareLabel: "实验使用占比", part: usedDatasetCount, total: datasetCount,
    },
    {
      label: "已评测框架", value: frameworkCount, detail: activeGroup ? "当前评测组 " + ranked.length + " 个" : "暂无有效评分组",
      icon: "agent", page: "evaluation", shareLabel: "本组占比", part: activeGroup ? ranked.length : null, total: frameworkCount,
    },
  ];
  const recent = data?.experiments.slice(0, 3) ?? [];

  return (
    <main className="dashboard" aria-label="首页">
      <div className="console-page-heading">
        <h1>评测工作台</h1>
        <button type="button" className="console-primary" onClick={() => navigate("tasks")}>
          <ConsoleIcon name="plus" size={18} />新建评测任务
        </button>
      </div>

      <section className="dashboard-card dashboard-stats" aria-label="评测概览">
        {cards.map((card) => <StatCard key={card.page} {...card} navigate={navigate} />)}
      </section>

      <div className="dashboard-overview">
        <section className="dashboard-card dashboard-module dashboard-trend-card console-ink-surface" data-empty={average === null} aria-labelledby="dashboard-trend-title">
          <div className="dashboard-module-heading">
            <h2 id="dashboard-trend-title">评测趋势</h2>
            {activeGroup && <select aria-label="选择评测组" title={activeGroup.label}
              value={activeCohort} onChange={(event) => setSelectedCohort(event.currentTarget.value)}>
              {[...cohorts].map(([id, group]) => <option key={id} value={id}>{group.label}</option>)}
            </select>}
          </div>
          {average === null ? (
            <p className="dashboard-trend-empty" role={loading ? "status" : undefined}>
              {loading ? "正在加载评分…" : "最近 12 场有运行记录的实验中暂无有效主评分。"}
            </p>
          ) : (
            <>
              <dl className="dashboard-score-summary numeric">
                <div><dt>实验等权均分</dt><dd>{formatScore(average)}</dd></div>
                <div><dt>有评分的实验</dt><dd>{scopedScores.length}</dd></div>
                <div><dt>主评分覆盖</dt><dd title={coverage(covered, planned)}>{planned > 0 ? covered + "/" + planned : "—"}</dd></div>
              </dl>
              <DashboardScoreTrend key={activeCohort} scores={scopedScores} />
              <p className="dashboard-trend-note" title={activeGroup?.label}>
                {activeGroup?.title} · 最近 12 场内的同组评分，覆盖范围可能不同
              </p>
            </>
          )}
        </section>

        <div className="dashboard-summary-rail">
          <section className="dashboard-card dashboard-module dashboard-rank-card" aria-labelledby="dashboard-rank-title">
            <div className="dashboard-module-heading"><h2 id="dashboard-rank-title">框架表现</h2></div>
            {ranked.length > 0 ? (
              <>
                <p className="dashboard-module-caption">同组各框架最新有效实验</p>
                <div className="dashboard-ranking-head" aria-hidden="true"><span>框架</span><span>样本均分 / 主评分覆盖</span></div>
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
              </>
            ) : <p className="console-empty">暂无可比较的框架记录。</p>}
          </section>

          <section className="dashboard-card dashboard-module" aria-labelledby="dashboard-dataset-title">
            <div className="dashboard-module-heading">
              <h2 id="dashboard-dataset-title">测试集构成</h2>
              <button type="button" className="console-link" onClick={() => navigate("datasets")}>管理 <ConsoleIcon name="arrow" size={15} /></button>
            </div>
            {generatedShare != null && <div className="console-meter dashboard-dataset-meter" aria-hidden="true"><i style={{ width: generatedShare + "%" }} /></div>}
            <dl className="dashboard-dataset-summary">
              <div><dt>生成测试集</dt><dd className="numeric">{generatedCount ?? "—"}</dd></div>
              <div><dt>其他测试集</dt><dd className="numeric">{datasetCount != null && generatedCount != null ? datasetCount - generatedCount : "—"}</dd></div>
            </dl>
          </section>
        </div>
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
              <thead><tr><th scope="col">基准 / 版本</th><th scope="col">框架</th><th scope="col">运行结果</th><th scope="col">主评分覆盖</th><th scope="col">样本均分</th><th scope="col">记录时间</th><th scope="col" aria-label="详情" /></tr></thead>
              <tbody>
                {recent.map((experiment) => {
                  const agent = dbAgentFromExperiment(experiment);
                  const s = experiment.result_summary;
                  const version = experiment.dataset_version_id;
                  const running = runs.find((run) => run.experiment_id === experiment.id && isBenchmarkRunActive(run));
                  const tone = running ? "running" : !s.planned ? "empty" : s.succeeded < s.planned || s.failed > 0 ? "partial" : "complete";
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
                      <td className="numeric">{coverage(s.metric ? s.valid : null, s.planned)}</td>
                      <td className="numeric dashboard-recent-score">{formatScore(s.primary.sample_mean)}</td>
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
