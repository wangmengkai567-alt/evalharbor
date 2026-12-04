"""Routes for submitting and tracking benchmark experiments."""

from __future__ import annotations

import subprocess
from typing import Annotated
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request
from fastapi.encoders import jsonable_encoder
from fastapi.responses import HTMLResponse, JSONResponse
from sqlalchemy import select
from strawberry.relay import GlobalID

from a2e.db.models import Dataset, DatasetVersion
from a2e.server.api.types.node import from_global_id_with_expected_type
from a2e.server.authorization import is_not_locked
from a2e.server.benchmark_runs import (
    WORKSPACE_RUN_OPTIONS,
    ExperimentCommand,
    ExperimentRunRequest,
    GeneratedRunRequest,
    benchmark_command,
    generated_command,
    read_jobs,
    read_registry,
    register_job,
    serialize_job,
)
from a2e.server.generated_adapters import generated_adapters

from .v1.datasets import DATASET_NODE_NAME, DATASET_VERSION_NODE_NAME

a2e_router = APIRouter(prefix="/v1/a2e", tags=["A2E"])


# ─── routes ─────────────────────────────────────────────────────────────

@a2e_router.get("/registry")
def get_registry() -> JSONResponse:
    try:
        return JSONResponse(read_registry())
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except subprocess.TimeoutExpired as exc:
        raise HTTPException(status_code=503, detail="读取评测选项超时。") from exc
    except (OSError, ValueError) as exc:
        raise HTTPException(status_code=503, detail="无法读取 task 环境中的评测选项。") from exc


@a2e_router.get("/run-options")
def get_workspace_run_options() -> dict[str, list[str]]:
    return WORKSPACE_RUN_OPTIONS


async def _generated_dataset_command(
    request: Request, selection: GeneratedRunRequest
) -> ExperimentCommand:
    try:
        adapter = generated_adapters().get(selection.agent)
    except ValueError as exc:
        raise HTTPException(503, detail=str(exc)) from exc
    if adapter is None:
        raise HTTPException(422, detail="所选适配器尚未在服务端注册。")

    try:
        dataset_id = from_global_id_with_expected_type(
            GlobalID.from_id(selection.dataset), DATASET_NODE_NAME
        )
        version_id = from_global_id_with_expected_type(
            GlobalID.from_id(selection.version_id), DATASET_VERSION_NODE_NAME
        )
    except ValueError as exc:
        raise HTTPException(422, detail="测试集或版本编号无效。") from exc

    async with request.app.state.db() as session:
        version = await session.scalar(
            select(DatasetVersion.id)
            .join(Dataset, Dataset.id == DatasetVersion.dataset_id)
            .where(
                DatasetVersion.id == version_id,
                DatasetVersion.dataset_id == dataset_id,
                Dataset.metadata_["source"].as_string() == "generated",
            )
        )
    if version is None:
        raise HTTPException(404, detail="在该自定义测试集中找不到所选版本。")
    return generated_command(selection, adapter)


@a2e_router.get("/generated-adapters")
def list_generated_adapters() -> list[dict[str, str]]:
    try:
        return [
            {"id": adapter_id, "label": adapter.label}
            for adapter_id, adapter in generated_adapters().items()
        ]
    except ValueError as exc:
        raise HTTPException(503, detail=str(exc)) from exc


@a2e_router.post("/run-experiment", dependencies=[Depends(is_not_locked)])
async def run_experiment(
    request: Request,
    req: ExperimentRunRequest,
    idempotency_key: Annotated[UUID | None, Header()] = None,
) -> JSONResponse:
    command = (
        await _generated_dataset_command(request, req)
        if isinstance(req, GeneratedRunRequest)
        else benchmark_command(req)
    )
    db = request.app.state.db
    job_id = (idempotency_key or uuid4()).hex
    try:
        job, created = await register_job(db, job_id, req)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    if created:
        request.state.benchmark_run_tasks.start(job_id, command)
    else:
        job = (await read_jobs(db, job_id=job_id))[0]
    payload = serialize_job(job)
    payload.update(job_id=job_id, detail=job.message)
    return JSONResponse(jsonable_encoder(payload))


@a2e_router.get("/jobs/{job_id}")
async def get_job(request: Request, job_id: str) -> JSONResponse:
    jobs = await read_jobs(request.app.state.db, job_id=job_id)
    if not jobs:
        raise HTTPException(status_code=404, detail="未找到该任务")
    return JSONResponse(jsonable_encoder(serialize_job(jobs[0])))


@a2e_router.get("/jobs")
async def list_jobs(
    request: Request, limit: Annotated[int | None, Query(ge=1, le=100)] = None
) -> JSONResponse:
    jobs = await read_jobs(request.app.state.db, limit=limit)
    return JSONResponse(jsonable_encoder({"jobs": [serialize_job(job) for job in jobs]}))


# ─── HTML form (no React build needed) ────────────────────────────────────────

# Mounted on the bare ``/a2e/run`` path so users can hit it without touching
# the existing UI. Tailwind-style flat tech look; no external CSS dep.

_HTML_PAGE = """<!DOCTYPE html>
<html lang="zh-CN"><head>
<meta charset="UTF-8" />
<title>A2E — 运行评测实验</title>
<link rel="icon" href="/favicon.ico" type="image/x-icon" />
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Geist:wght@300..700&family=Geist+Mono:wght@400..600&display=swap" rel="stylesheet">
<style>
  :root {
    --bg:#f6f8fb;
    --surface:#ffffff;
    --surface-soft:#f0f4fa;
    --border:#dde3ec;
    --text:#0f172a;
    --muted:#64748b;
    --accent:#2563eb;
    --accent-hi:#1d4ed8;
    --accent-soft:#dbeafe;
    --cyan:#06b6d4;
    --ok:#10b981;
    --warn:#f59e0b;
    --err:#ef4444;
    --shadow:0 1px 2px rgba(15,23,42,.04), 0 12px 30px rgba(37,99,235,.08);
  }
  * { box-sizing: border-box; }
  html, body { margin:0; padding:0; background:var(--bg); color:var(--text);
    font-family:"Geist","Inter","SF Pro Text","PingFang SC","Microsoft YaHei",system-ui,sans-serif; min-height:100vh; }
  /* tech-feel gradient stripe at the top */
  body::before { content:""; position:fixed; top:0; left:0; right:0; height:3px;
    background:linear-gradient(90deg,var(--accent),var(--cyan),var(--accent)); z-index:99; }

  /* ───────────────── header / sidebar ───────────────── */
  .top-nav { background:var(--surface); border-bottom:1px solid var(--border);
    padding:14px 32px; display:flex; align-items:center; gap:20px;
    box-shadow:0 1px 0 rgba(15,23,42,.04); position:sticky; top:0; z-index:50; }
  .top-nav img { height:32px; }
  .top-nav .title { font-size:16px; font-weight:600; letter-spacing:.2px; }
  .top-nav .sub { font-size:11px; color:var(--muted); font-family:"Geist Mono",monospace;
    background:var(--accent-soft); color:var(--accent); padding:2px 8px; border-radius:999px;
    text-transform:uppercase; letter-spacing:.5px; }
  .top-nav .tabs { display:flex; gap:4px; margin-left:auto; }
  .top-nav .tab { font-size:13px; color:var(--muted); text-decoration:none;
    padding:8px 14px; border-radius:6px; transition:.15s; }
  .top-nav .tab:hover { background:var(--surface-soft); color:var(--text); }
  .top-nav .tab.active { background:var(--accent); color:white; }

  /* ───────────────── layout ───────────────── */
  main { max-width:1280px; margin:24px auto; padding:0 32px; display:grid;
    grid-template-columns: minmax(0,1.05fr) minmax(0,.95fr); gap:24px; }
  @media (max-width:1024px) { main { grid-template-columns:1fr; } }

  .card { background:var(--surface); border:1px solid var(--border); border-radius:12px;
    padding:24px 28px; margin-bottom:20px; box-shadow:var(--shadow); }
  .card h2 { font-size:11px; color:var(--accent); margin:0 0 18px 0;
    text-transform:uppercase; letter-spacing:1.5px; font-weight:700;
    display:flex; align-items:center; gap:8px; }
  .card h2::before { content:""; width:12px; height:2px; background:var(--accent);
    display:inline-block; border-radius:2px; }

  /* form rows */
  .row { display:grid; grid-template-columns:140px 1fr; gap:14px; align-items:center;
    margin-bottom:14px; }
  .row label { color:var(--muted); font-size:13px; font-weight:500; }
  select, input { width:100%; background:var(--surface); color:var(--text);
    border:1px solid var(--border); border-radius:8px; padding:9px 12px;
    font-family:inherit; font-size:13px; outline:none; transition:.15s; }
  select:focus, input:focus { border-color:var(--accent);
    box-shadow:0 0 0 3px rgba(37,99,235,.15); }
  input::placeholder { color:#94a3b8; }

  /* run button */
  .run-bar { display:flex; align-items:center; gap:14px; margin-top:20px;
    padding-top:18px; border-top:1px solid var(--border); }
  .run-bar .summary { flex:1; font-size:12px; color:var(--muted);
    font-family:"Geist Mono",monospace; }
  .run-bar .summary b { color:var(--accent); font-weight:600; }
  button.primary { background:var(--accent); color:white; border:none; border-radius:8px;
    padding:10px 24px; font-family:inherit; font-size:14px; font-weight:600;
    cursor:pointer; transition:.15s; letter-spacing:.3px; box-shadow:0 4px 12px rgba(37,99,235,.25); }
  button.primary:hover { background:var(--accent-hi); transform:translateY(-1px); }
  button.primary:disabled { background:var(--border); color:var(--muted);
    cursor:not-allowed; box-shadow:none; transform:none; }

  /* status panel */
  .status-head { display:flex; align-items:center; gap:10px; margin-bottom:14px; }
  .pill { display:inline-block; padding:3px 12px; border-radius:999px; font-size:11px;
    font-weight:600; text-transform:uppercase; letter-spacing:.5px;
    font-family:"Geist Mono",monospace; }
  .pill.idle { background:var(--surface-soft); color:var(--muted); }
  .pill.pending { background:#fef3c7; color:var(--warn); }
  .pill.running { background:var(--accent-soft); color:var(--accent); }
  .pill.done { background:#d1fae5; color:var(--ok); }
  .pill.error, .pill.interrupted { background:#fee2e2; color:var(--err); }
  .log { background:var(--surface-soft); border:1px solid var(--border); border-radius:8px;
    padding:14px 16px; font-size:12px; font-family:"Geist Mono",monospace; line-height:1.6;
    max-height:380px; overflow:auto; white-space:pre-wrap; color:#1e293b; }
  .log .ts { color:var(--muted); }
  .log .ok { color:var(--ok); font-weight:600; }
  .log .err { color:var(--err); font-weight:600; }

  /* result links */
  .result-links { display:flex; gap:10px; margin-top:14px; flex-wrap:wrap; }
  .result-links a { display:inline-flex; align-items:center; gap:6px; padding:8px 16px;
    background:var(--accent); color:white; text-decoration:none; border-radius:8px;
    font-size:13px; font-weight:500; transition:.15s; box-shadow:0 2px 8px rgba(37,99,235,.18); }
  .result-links a:hover { background:var(--accent-hi); }
  .result-links a.secondary { background:var(--surface); color:var(--accent);
    border:1px solid var(--accent); box-shadow:none; }
  .result-links a.secondary:hover { background:var(--accent-soft); }

  /* helpful "why" footer */
  .info-box { font-size:12px; color:var(--muted); padding:14px 16px;
    background:var(--surface-soft); border:1px solid var(--border); border-radius:8px;
    line-height:1.6; font-family:"Geist Mono",monospace; margin-top:12px; }
  .info-box b { color:var(--accent); }
</style>
</head><body>
<nav class="top-nav">
  <img src="/ailab-logo.png" alt="上海人工智能实验室" />
  <span class="title">A2E 智能体评测平台</span>
  <span class="sub">实验启动</span>
  <span class="tabs">
    <a class="tab active" href="/a2e/run">▶ 运行</a>
    <a class="tab" href="/datasets">数据集</a>
    <a class="tab" href="/experiments">实验</a>
    <a class="tab" href="/projects">项目</a>
  </span>
</nav>

<main>
  <!-- LEFT COLUMN — form -->
  <div>
    <div class="card">
      <h2>① 选择评测配置</h2>
      <div class="row"><label>数据集</label><select id="dataset"></select></div>
      <div class="row"><label>智能体框架</label><select id="agent"></select></div>
      <div class="row" style="align-items:start;">
        <label>自动评分器</label>
        <div id="grader-meta" class="info-box" style="margin-top:0;">
          <b id="grader-id">正在加载…</b><br>
          <span id="grader-details">根据所选基准测试自动确定。</span>
        </div>
      </div>
      <div class="row"><label>样本数</label><input id="n" type="number" value="1" min="1" max="20" /></div>
      <div class="row"><label>领域</label><input id="domain" placeholder="选填。τ 系列基准可填写 retail 或 airline" /></div>
    </div>

    <div class="card">
      <h2>② 大语言模型接口（选填）</h2>
      <div class="row"><label>模型</label><input id="model" value="qwen-plus" placeholder="如 qwen-plus、qwen-max（非推理指令模型）" /></div>
      <div class="row"><label title="OPENAI_API_BASE">API 地址</label><input id="api_base" value="http://35.220.164.252:3888/v1/" placeholder="http://.../v1/" /></div>
      <div class="row"><label title="OPENAI_API_KEY">API 密钥</label><input id="api_key" type="password" placeholder="请输入 API 密钥（如 sk-…）" /></div>
      <div class="info-box">
        <b>langgraph</b> 支持兼容 OpenAI 的接口。
        模型、地址或密钥留空时，会使用服务端对应的环境变量
        <b>OPENAI_API_BASE</b>、<b>OPENAI_API_KEY</b> 或 <b>A2E_LANGGRAPH_MODEL</b>。
      </div>
      <div id="claude-warn" class="info-box" style="display:none;background:#fef3c7;border-color:#fbbf24;color:#92400e;">
        <b>claude-sdk 运行要求</b>。此智能体使用 Anthropic 的 <code>claude-agent-sdk</code> 启动 Claude Code CLI。
        请确保 <code>claude</code> 命令位于 PATH 中，并为 A2E 服务设置 <code>ANTHROPIC_API_KEY</code>。
        使用兼容 OpenAI 的接口时，请选择 <b>langgraph</b>。
      </div>
      <div id="isolated-warn" class="info-box" style="display:none;background:#fef3c7;border-color:#fbbf24;color:#92400e;">
        <b>独立环境</b>。<code id="isolated-name">该智能体框架</code> 使用自己的 uv 环境。
        请先运行 <code>cd task/agents/<span id="isolated-path">…</span> &amp;&amp; uv sync</code> 安装依赖。
      </div>
      <div class="run-bar">
        <div class="summary" id="summary">…</div>
        <button class="primary" id="run">▶ 运行实验</button>
      </div>
    </div>
  </div>

  <!-- RIGHT COLUMN — live status -->
  <div>
    <div class="card">
      <div class="status-head">
        <h2 style="margin:0;">运行进度</h2>
        <span id="status-pill" class="pill idle">待启动</span>
      </div>
      <div id="log" class="log">请在左侧选择评测配置，然后点击「运行实验」。</div>
      <div class="result-links" id="result-links" style="display:none;"></div>
    </div>

    <div class="card">
      <h2>页面说明</h2>
      <div class="info-box" style="margin-top:0;">
        <b>运行</b>。选择数据集和智能体框架，系统会自动运行基准评分器。<br>
        <b>数据集</b>。查看已上传的数据集。<br>
        <b>实验</b>。查看历史实验和各样本的评分。<br>
        <b>项目</b>。查看 OpenTelemetry 记录的模型与工具调用轨迹。<br>
        实验结束后，可通过结果链接直接打开对应实验。
      </div>
    </div>
  </div>
</main>

<script>
const $ = (id) => document.getElementById(id);
let currentJob = null;
let pollHandle = null;

function updateSummary() {
  const ds = $("dataset").value || "?";
  const ag = $("agent").value || "?";
  const grader = (DATASET_META[ds] && DATASET_META[ds].grader) || {};
  $("summary").innerHTML = `<b>${ds}</b> × <b>${ag}</b> × 评分器 <b>${grader.id || "?"}</b>`;
}

// Fixed render order for the agent <optgroup> labels — must match the
// React A2ERunPage taxonomy.
const AGENT_GROUP_LABELS = {
  "Agent-first frameworks": "智能体框架",
  "Orchestration frameworks": "编排框架",
  "Vendor agent SDKs": "厂商智能体 SDK",
};
const AGENT_GROUP_ORDER = Object.keys(AGENT_GROUP_LABELS);
const GRADER_MODE_LABELS = { inline: "运行时评分", posthoc: "运行后评分" };
const STATUS_LABELS = { idle: "待启动", pending: "排队中", running: "运行中", done: "已完成", error: "失败" };
let AGENT_META = {};
let DATASET_META = {};

function updateGraderMetadata() {
  const ds = $("dataset").value;
  const grader = (DATASET_META[ds] && DATASET_META[ds].grader) || {};
  $("grader-id").textContent = grader.id || "暂无评分器";
  const details = [
    GRADER_MODE_LABELS[grader.mode] || grader.mode,
    grader.official === true ? "官方" : (grader.official === false ? "非官方" : null),
    grader.source,
    grader.version,
  ].filter(Boolean);
  $("grader-details").textContent = details.join(" · ") || "根据所选基准测试自动确定。";
}

function syncAgentWarnings() {
  const a = $("agent").value;
  $("claude-warn").style.display = (a === "claude-sdk") ? "block" : "none";
  const isolated = !!(AGENT_META[a] && AGENT_META[a].isolated);
  $("isolated-warn").style.display = isolated ? "block" : "none";
  if (isolated) {
    $("isolated-name").textContent = a;
    $("isolated-path").textContent = a;
  }
}

async function loadRegistry() {
  const r = await fetch("/v1/a2e/registry").then((x) => x.json());
  AGENT_META = r.agent_meta || {};
  DATASET_META = r.dataset_meta || {};
  const dsel = $("dataset");
  r.datasets.forEach((d) => { const o = document.createElement("option"); o.value = o.text = d; dsel.appendChild(o); });
  const asel = $("agent");
  // Group agents by `agent_meta[a].group`; fixed group order; sort within
  // each group by name; skip empty groups. Agents lacking metadata fall
  // back to the first group.
  const groups = {};
  AGENT_GROUP_ORDER.forEach((g) => { groups[g] = []; });
  r.agents.forEach((a) => {
    const g = (AGENT_META[a] && AGENT_META[a].group) || AGENT_GROUP_ORDER[0];
    (groups[g] = groups[g] || []).push(a);
  });
  const orderedLabels = AGENT_GROUP_ORDER.concat(
    Object.keys(groups).filter((g) => AGENT_GROUP_ORDER.indexOf(g) === -1)
  );
  orderedLabels.forEach((label) => {
    const items = groups[label] || [];
    if (!items.length) return;
    const og = document.createElement("optgroup");
    og.label = AGENT_GROUP_LABELS[label] || label;
    items.slice().sort((x, y) => x.localeCompare(y)).forEach((a) => {
      const o = document.createElement("option");
      o.value = o.text = a;
      og.appendChild(o);
    });
    asel.appendChild(og);
  });
  $("dataset").onchange = () => { updateGraderMetadata(); updateSummary(); };
  $("agent").onchange = () => { syncAgentWarnings(); updateSummary(); };
  syncAgentWarnings();
  updateGraderMetadata();
  updateSummary();
}

function appendLog(text, cls) {
  const t = new Date().toLocaleTimeString("zh-CN");
  const log = $("log");
  const cleanLine = "\\n" + `<span class=\\"ts\\">[${t}]</span> `;
  if (cls) {
    log.innerHTML += cleanLine + `<span class=\\"${cls}\\">${text}</span>`;
  } else {
    log.innerHTML += cleanLine + text;
  }
  log.scrollTop = log.scrollHeight;
}

function setStatus(name) {
  const p = $("status-pill");
  p.className = "pill " + (name || "idle");
  p.textContent = STATUS_LABELS[name || "idle"] || "未知状态";
}

async function startRun() {
  const payload = {
    dataset: $("dataset").value, agent: $("agent").value,
    n: parseInt($("n").value || "1", 10),
    domain: $("domain").value || null, model: $("model").value || null,
    api_base: $("api_base").value || null, api_key: $("api_key").value || null,
  };
  $("log").innerHTML = "<span class=\\"ts\\">→</span> POST /v1/a2e/run-experiment\\n" + JSON.stringify({ dataset: payload.dataset, agent: payload.agent, n: payload.n }, null, 2);
  $("run").disabled = true;
  $("result-links").style.display = "none";
  setStatus("pending");
  try {
    const r = await fetch("/v1/a2e/run-experiment", {
      method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify(payload),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j.detail || r.statusText);
    currentJob = j.job_id;
    appendLog("← 任务 " + j.job_id + " · " + j.detail);
    appendLog("每 2 秒刷新运行进度…");
    pollHandle = setInterval(pollJob, 2000);
  } catch (e) {
    setStatus("error");
    appendLog("✗ " + e.message, "err");
    $("run").disabled = false;
  }
}

async function pollJob() {
  if (!currentJob) return;
  const j = await fetch("/v1/a2e/jobs/" + currentJob).then((x) => x.json());
  setStatus(j.status);
  if (j.message && j.message !== window._last_msg) {
    window._last_msg = j.message;
    appendLog(j.message);
  }
  if (j.status === "done" || j.status === "error" || j.status === "interrupted") {
    clearInterval(pollHandle); $("run").disabled = false;
    if (j.status === "done") {
      appendLog("✓ 实验已完成", "ok");
      const rl = $("result-links");
      rl.innerHTML = "";
      rl.style.display = "flex";
      if (j.experiment_url) {
        const a = document.createElement("a");
        a.href = j.experiment_url;
        a.textContent = "→ 查看实验结果";
        rl.appendChild(a);
      }
      const a2 = document.createElement("a");
      a2.href = "/datasets"; a2.className = "secondary";
      a2.textContent = "数据集";
      rl.appendChild(a2);
      const a3 = document.createElement("a");
      a3.href = "/projects"; a3.className = "secondary";
      a3.textContent = "项目轨迹";
      rl.appendChild(a3);
    } else {
      appendLog("✗ " + (j.message || "实验失败"), "err");
    }
  }
}

$("run").onclick = startRun;
loadRegistry();
</script>
</body></html>
"""


@a2e_router.get("/", include_in_schema=False)
def aep_root() -> JSONResponse:
    """Tiny welcome JSON; the real entry is GET /a2e/run (served by app.py)."""
    return JSONResponse({"name": "A2E", "ui": "/a2e/run"})


def a2e_html_page() -> HTMLResponse:
    return HTMLResponse(_HTML_PAGE)
