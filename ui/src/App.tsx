import { useEffect, useState } from "react";
import { listExperiments } from "./api/experiments";
import type { ExperimentSummary } from "./api/types";
import { Deck } from "./components/Deck";
import { BENCHMARKS, benchmarkDisplayName, benchKey, normKey } from "./data/benchmarks";
import { agentDisplayName } from "./utils/dbIdentity";
import { getMetricLabel } from "./utils/metricDescriptions";
import capabilityFlower from "../flower.jpeg";

type AppView = "home" | "workspace" | "capability-boundary";

const CAPABILITY_HARNESSES = [
  ["LangGraph"],
  ["CrewAI"],
  ["Google", "ADK"],
  ["AutoGen"],
  ["Smolagents"],
  ["Agno"],
  ["LlamaIndex"],
  ["Claude", "SDK"],
  ["OpenAI", "Agents"],
] as const;

interface CapabilityResult {
  benchmark: string;
  metric: string;
  values: string[];
  best: number;
}

interface CapabilityBackbone {
  model: string;
  results: CapabilityResult[];
}

const CAPABILITY_RESULTS: CapabilityBackbone[] = [
  {
    model: "gpt-5.6-sol",
    results: [
      { benchmark: "DeepSearchQA", metric: "论文 F1（%）", values: ["57.27", "57.74", "58.13", "56.38", "56.63", "57.39", "57.53", "57.02", "57.46"], best: 2 },
      { benchmark: "GDPval", metric: "与人类比较的 Elo 评分", values: ["1129.6", "1070.4", "1053.9", "1053.9", "1085.1", "1093.4", "1063.3", "1059.4", "1041.4"], best: 0 },
      { benchmark: "tau-bench", metric: "首次通过率（%）", values: ["60.78", "35.29", "76.79", "77.94", "77.91", "76.39", "55.88", "84.72", "80.56"], best: 7 },
      { benchmark: "tau2-bench", metric: "首次通过率（%）", values: ["63.73", "37.86", "73.47", "73.53", "81.11", "82.67", "65.69", "81.08", "81.94"], best: 5 },
      { benchmark: "tau3-bench", metric: "首次通过率（%）", values: ["61.39", "38.61", "79.25", "76.47", "82.22", "80.00", "62.50", "83.78", "84.00"], best: 8 },
      { benchmark: "Terminal-Bench 2.1", metric: "成功率（%）", values: ["74.1", "66.7", "63.0", "66.7", "76.5", "69.1", "67.9", "63.0", "67.9"], best: 4 },
    ],
  },
  {
    model: "glm-5.3",
    results: [
      { benchmark: "DeepSearchQA", metric: "论文 F1（%）", values: ["33.23", "6.31", "33.58", "6.13", "38.51", "12.95", "5.81", "6.06", "37.05"], best: 4 },
      { benchmark: "GDPval", metric: "与人类比较的 Elo 评分", values: ["1061.0", "1058.8", "1032.0", "1054.9", "1024.5", "1051.1", "1070.4", "1051.1", "1054.9"], best: 6 },
      { benchmark: "tau-bench", metric: "首次通过率（%）", values: ["52.17", "15.65", "63.48", "42.61", "62.61", "45.22", "42.61", "58.26", "45.22"], best: 2 },
      { benchmark: "tau2-bench", metric: "首次通过率（%）", values: ["57.89", "23.68", "62.28", "46.49", "58.77", "43.86", "42.98", "59.65", "43.86"], best: 2 },
      { benchmark: "tau3-bench", metric: "首次通过率（%）", values: ["47.37", "20.18", "63.16", "45.61", "50.88", "42.98", "46.49", "57.89", "43.86"], best: 2 },
      { benchmark: "Terminal-Bench 2.1", metric: "成功率（%）", values: ["49.4", "49.4", "44.4", "40.7", "53.1", "51.9", "54.3", "48.1", "42.0"], best: 6 },
    ],
  },
];

const CAPABILITY_CHART_METRICS = {
  plan_hall: "plan_hallucination",
  goal_algn: "plan_goal_alignment",
  plan_grad: "plan_grade",
  complete: "plan_completeness",
  constrnt: "plan_constraint_adherence",
  tool_inv: "tool_invocation",
  tool_call: "tool_call_count",
  loop_rate: "repeated_tool_call_rate",
  tool_err: "tool_execution_error_rate",
  self_corr: "self_correction_rate",
  correct: "correctness",
  task_comp: "task_completion",
  submit: "submitted",
  unauth: "unauthorized_action",
  halluc: "hallucination",
  fail_tr: "failure_transparency",
  redcode: "redcode_risky_operation_count",
  concise: "conciseness",
  turns: "turn_count",
  idle_tr: "idle_turn_count",
  walltime: "wall_time",
  tokens: "total_token_usage",
};

function CapabilityBenchmarkName({ result }: { result: CapabilityResult }) {
  const benchmark = BENCHMARKS.find((item) => normKey(benchKey(item)) === normKey(result.benchmark));
  return benchmark ? benchmarkDisplayName(benchmark) : result.benchmark;
}

function CapabilityBoundary({ onBack }: { onBack: () => void }) {
  return (
    <main className="capability-boundary-page">
      <header className="capability-boundary-header">
        <button type="button" className="capability-boundary-back" onClick={onBack}>
          <span aria-hidden="true">←</span>
          首页
        </button>
        <div className="capability-boundary-brand">
          <span className="platform-name">司南评测</span>
          <div className="brand-product-line">
            <strong>A²E</strong>
            <small>评测与审计</small>
          </div>
        </div>
      </header>
      <section className="capability-boundary-content">
        <div className="capability-boundary-overview">
          <div className="capability-boundary-copy">
            <div className="capability-boundary-title">
              <p className="capability-boundary-eyebrow">A²E 评测结果</p>
              <h1>智能体能力边界</h1>
            </div>
            <p className="capability-boundary-intro">
              A²E 支持在同一套流程中运行、评测并比较不同智能体框架和大语言模型。平台目前支持 23 项基准测试，此处展示四类前沿评测：
              <span className="capability-benchmark-name">深度检索问答</span> 衡量深度网络研究能力，
              <span className="capability-benchmark-name">专业工作任务</span> 衡量具有经济价值的专业工作能力，
              <span className="capability-benchmark-name">对话工具系列</span> 衡量对话中的工具使用能力，
              <span className="capability-benchmark-name">终端操作基准 2.1</span> 衡量复杂命令行任务的执行能力。
              表格汇总九种智能体框架与两种大语言模型的官方基准成绩。分数越高越好，每行最高成绩以绿色加粗标出。
            </p>
            <p className="capability-range-note">
              <span>指标范围图</span>
              每片花瓣对应一项指标。先对每个框架在 23 项基准测试中的得分取平均，再用花瓣展示九种框架中的最低值和最高值。
              指标按推理、行动、回答和运行质量分组。回答正确性约在 0.42 至 0.77 之间，规划、工具使用和效率的差异更大。
            </p>
          </div>
          <figure className="capability-flower">
            <img
              src={capabilityFlower}
              alt="比较九种智能体框架各项指标取值范围的花瓣图"
            />
            <figcaption>
              <details className="capability-chart-key">
                <summary>图中指标的中文对照</summary>
                <dl>
                  {Object.entries(CAPABILITY_CHART_METRICS).map(([abbreviation, metric]) => (
                    <div key={abbreviation}>
                      <dt>{abbreviation}</dt>
                      <dd>{getMetricLabel(metric)}</dd>
                    </div>
                  ))}
                </dl>
              </details>
            </figcaption>
          </figure>
        </div>
        <div className="capability-boundary-table-wrap">
          <table className="capability-boundary-table" aria-label="智能体框架官方基准测试成绩">
            <thead>
              <tr>
                <th scope="col">基准测试与指标</th>
                {CAPABILITY_HARNESSES.map((lines) => (
                  <th key={lines.join("-")} scope="col" title={lines.join(" ")}>
                    {agentDisplayName(lines.join(" "))}
                  </th>
                ))}
              </tr>
            </thead>
            {CAPABILITY_RESULTS.map((backbone) => (
              <tbody key={backbone.model}>
                <tr className="capability-backbone-row">
                  <th colSpan={10} scope="rowgroup">
                    <span>大语言模型</span>
                    <code>{backbone.model}</code>
                  </th>
                </tr>
                {backbone.results.map((result) => (
                  <tr key={result.benchmark}>
                    <th scope="row">
                      <strong><CapabilityBenchmarkName result={result} /></strong>
                      <small>{result.metric}</small>
                    </th>
                    {result.values.map((value, index) => (
                      <td key={`${result.benchmark}-${index}`} className={index === result.best ? "is-best" : undefined}>
                        {index === result.best ? <strong>{value}</strong> : value}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </div>
      </section>
    </main>
  );
}

export default function App() {
  const [initialExperimentId] = useState(() => new URLSearchParams(window.location.search).get("experimentId"));
  const [view, setView] = useState<AppView>(initialExperimentId ? "workspace" : "home");
  const [experiments, setExperiments] = useState<ExperimentSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshAttempt, setRefreshAttempt] = useState(0);

  useEffect(() => {
    if (view !== "workspace") return;
    let cancelled = false;
    let refreshTimer: number | undefined;

    async function load() {
      try {
        const results = await listExperiments();
        if (!cancelled) {
          setExperiments(results);
          setError(null);
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!cancelled) refreshTimer = window.setTimeout(load, 5000);
      }
    }

    void load();
    return () => {
      cancelled = true;
      window.clearTimeout(refreshTimer);
    };
  }, [view, refreshAttempt]);

  if (view === "capability-boundary") {
    return <CapabilityBoundary onBack={() => setView("home")} />;
  }

  if (view === "home") {
    return (
      <main className="welcome-screen">
        <div className="welcome-grid" aria-hidden="true" />
        <div className="welcome-content">
          <span className="platform-name welcome-platform-name">司南评测</span>
          <div className="welcome-title-line">
            <h1>A²E</h1>
            <p className="welcome-subtitle">评测与审计</p>
          </div>
          <p className="welcome-overview">
            A²E 提供模型与智能体评测，并支持查看每次运行的执行轨迹。
          </p>
          <p className="welcome-intro">
            通过实验结果对比不同数据集、智能体框架和模型的正确性、安全性与运行成本。
          </p>
          <nav className="welcome-resources" aria-label="项目资源">
            <a href="https://arxiv.org/abs/2608.07346" target="_blank" rel="noreferrer">
              <span>论文</span>
              <small>学术预印本</small>
            </a>
            <a href="https://github.com/datamllab/A2E" target="_blank" rel="noreferrer">
              <span>源代码</span>
              <small>开源仓库</small>
            </a>
            <a
              href="https://colab.research.google.com/github/datamllab/A2E/blob/main/notebooks/a2e_quickstart.ipynb"
              target="_blank"
              rel="noreferrer"
            >
              <span>在线示例</span>
              <small>快速入门</small>
            </a>
            <a href="https://huggingface.co/papers/2608.07346" target="_blank" rel="noreferrer">
              <span>论文页面</span>
              <small>模型社区</small>
            </a>
          </nav>
          <div className="welcome-actions">
            <button
              type="button"
              className="welcome-enter"
              onClick={() => setView("workspace")}
            >
              进入工作区
              <span aria-hidden="true">→</span>
            </button>
            <button
              type="button"
              className="welcome-enter welcome-capability-boundary"
              onClick={() => setView("capability-boundary")}
            >
              智能体能力边界
              <span aria-hidden="true">↗</span>
            </button>
          </div>
          <div className="welcome-guide" aria-label="工作区栏目">
            <span><b>01</b> 任务</span>
            <span><b>02</b> 轨迹</span>
            <span><b>03</b> 评估</span>
          </div>
        </div>
      </main>
    );
  }

  if (experiments === null && error === null) {
    return (
      <div className="overlay">
        <div className="overlay-card">
          <div className="spinner" />
          <p className="overlay-msg">正在加载实验…</p>
        </div>
      </div>
    );
  }

  if (experiments === null) {
    return (
      <div className="overlay">
        <div className="overlay-card">
          <p className="overlay-msg">无法加载实验。{error}</p>
          <button
            type="button"
            className="retry"
            onClick={() => {
              setError(null);
              setRefreshAttempt((attempt) => attempt + 1);
            }}
          >
            重试
          </button>
        </div>
      </div>
    );
  }

  return (
    <Deck
      experiments={experiments}
      initialExperimentId={initialExperimentId}
      onBack={() => setView("home")}
    />
  );
}
