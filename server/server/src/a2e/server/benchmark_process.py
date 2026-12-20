"""Run the registry and experiments with a restricted environment and process cleanup."""

from __future__ import annotations

import asyncio
import json
import logging
import os
import shutil
import signal
import subprocess
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager, suppress
from pathlib import Path
from typing import TYPE_CHECKING, Any

import psutil

if TYPE_CHECKING:
    from a2e.server.benchmark_commands import ExperimentCommand

logger = logging.getLogger(__name__)


BUDGET_ENV = {
    "A2E_MAX_TURNS", "A2E_MAX_STEPS", "A2E_MAX_TOKENS",
    "A2E_LLM_TIMEOUT", "A2E_RUN_DEADLINE", "A2E_AGNO_DEADLINE",
}


class RunnerError(RuntimeError):
    """Only fixed, user-facing diagnostics may cross the job boundary."""


def _task_env(spec: ExperimentCommand | None = None) -> dict[str, str]:
    # The service already loaded its .env. Never pass the whole server environment.
    names = {
        "PATH", "PATHEXT", "SYSTEMROOT", "WINDIR", "COMSPEC", "TEMP", "TMP", "TMPDIR",
        "USERPROFILE", "HOME", "LOCALAPPDATA", "APPDATA", "LANG", "UV", "UV_CACHE_DIR",
        "UV_PYTHON_INSTALL_DIR", "SSL_CERT_FILE", "REQUESTS_CA_BUNDLE",
        "HF_HOME", "HF_DATASETS_CACHE",
    }
    if spec:
        names.update({
            "A2E_API_KEY", "A2E_CLIENT_HEADERS", "A2E_HOST", "A2E_PORT", "A2E_HOST_ROOT_PATH",
            "A2E_COLLECTOR_ENDPOINT", "OTEL_EXPORTER_OTLP_ENDPOINT",
            "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY",
        })
        if spec.version_id is None:
            names.update({
                "HF_ENDPOINT", "HF_HUB_OFFLINE", "HF_TOKEN", "A2E_MODEL",
                "A2E_LEGACY_RUN_ROOT", "A2E_SANDBOX_CLEANUP", "DOCKER_HOST",
                "OPENAI_API_KEY", "OPENAI_API_BASE", *BUDGET_ENV,
            })
    env = {key: os.environ[key] for key in names if key in os.environ}
    if spec:
        env.update(spec.overrides)
        # The full ID list travels in the per-invocation file, not the OS environment.
        env["A2E_WEB_SNAPSHOT"] = json.dumps({
            k: v for k, v in spec.snapshot.items() if k != "sample_task_ids"
        })
    return {**env, "PYTHONUTF8": "1", "UV_NO_ENV_FILE": "1"}


def _task_command(script_name: str, args: tuple[str, ...]) -> tuple[list[str], Path]:
    uv = shutil.which(os.environ.get("UV", "uv"))
    if uv is None:
        raise RunnerError("找不到 uv，请确认启动 A²E 的环境可以执行 uv。")
    script = Path("task/examples") / script_name
    root = next(
        (parent for parent in Path(__file__).resolve().parents if (parent / script).is_file()),
        None,
    )
    if root is None:
        raise RunnerError("找不到实验运行器，请从 A²E 仓库启动服务。")
    command = [uv, "run", "--project", "task", "--frozen", "--no-sync"]
    return [*command, "python", str(script), *args], root


def generated_run_settings() -> dict[str, Any]:
    command, root = _task_command("run_generated_experiment.py", ("--settings",))
    try:
        result = subprocess.run(
            command, cwd=root, env=_task_env(), capture_output=True, timeout=30, check=True,
        )
        return json.loads(result.stdout)
    except subprocess.CalledProcessError as exc:
        raise RunnerError(_runner_error(exc.stderr.decode("utf-8", errors="replace"))) from None
    except (OSError, subprocess.TimeoutExpired, ValueError):
        raise RunnerError("无法读取自建测试集的运行设置。") from None


def read_registry(selection: dict[str, Any] | None = None) -> dict[str, Any]:
    command, root = _task_command("web_registry.py", ("--resolve",) if selection else ())
    env = _task_env()
    if selection:
        env.update({key: os.environ[key] for key in BUDGET_ENV if key in os.environ})
    completed = subprocess.run(
        command,
        cwd=root,
        env={**env, "HF_HUB_OFFLINE": "1"},
        input=json.dumps(selection) if selection else None,
        capture_output=True,
        encoding="utf-8",
        errors="replace",
        timeout=45,
        check=False,
    )
    if completed.returncode:
        raise RunnerError(_runner_error(completed.stderr))
    return json.loads(completed.stdout)


def _runner_error(output: str) -> str:
    diagnostic = output.lower()
    if "failed to spawn" in diagnostic or "modulenotfounderror" in diagnostic:
        return (
            "评测环境缺少依赖，请在仓库根目录执行 "
            "uv sync --project task --frozen --all-packages。"
        )
    if "测试集版本与请求不一致" in diagnostic or "测试集或版本不一致" in diagnostic:
        return "加载或创建实验时测试集版本与提交版本不一致。"
    if "unknown dataset" in diagnostic or "unknown agent" in diagnostic:
        return "评测环境中没有注册所选的基准测试或智能体框架。"
    if "requested" in diagnostic and "contains only" in diagnostic:
        return "样本数超过了这项基准可用的题目数。"
    if "裁判模型不能与生成模型相同" in diagnostic:
        return "裁判模型不能与生成模型相同。"
    if "自由回答用例需要网页配置的裁判模型" in diagnostic:
        return "自由回答用例需要网页配置的裁判模型。"
    if "裁判模型连接配置不完整" in diagnostic:
        return "裁判模型连接配置不完整，请在系统设置中检查。"
    if "huggingface" in diagnostic:
        return "无法加载基准数据，请检查 Hugging Face 的连接或本地数据缓存。"
    auth_errors = (
        "authenticationerror", "error code: 401", "status code: 401", "api_key client option"
    )
    if any(hint in diagnostic for hint in auth_errors):
        return "模型接口认证失败，请检查服务端的模型密钥和接口地址。"
    return "评测运行器执行失败，请查看 A²E 的服务日志。"


async def _stop_process(process: asyncio.subprocess.Process) -> None:
    if process.returncode is not None:
        return
    # Trial supervisors can start a separate POSIX session. Capture their identities
    # before the launcher exits so an orphan cannot outlive the execution slot.
    children = []
    with suppress(psutil.NoSuchProcess):
        children = psutil.Process(process.pid).children(recursive=True)
    if os.name == "nt":
        stop = await asyncio.create_subprocess_exec(
            "taskkill.exe", "/PID", str(process.pid), "/T", "/F",
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
        try:
            await asyncio.wait_for(stop.wait(), timeout=8)
        except TimeoutError:
            stop.kill()
            await stop.wait()
    else:
        with suppress(ProcessLookupError):
            os.killpg(process.pid, signal.SIGTERM)
    for child in reversed(children):
        with suppress(psutil.NoSuchProcess):
            child.kill()
    alive = []
    if children:
        _, alive = await asyncio.to_thread(psutil.wait_procs, children, timeout=5)
    try:
        await asyncio.wait_for(process.wait(), timeout=4)
    except TimeoutError:
        with suppress(ProcessLookupError):
            if os.name == "nt":
                process.kill()
            else:
                os.killpg(process.pid, signal.SIGKILL)
        await process.wait()
    for child in alive:
        with suppress(psutil.NoSuchProcess):
            if child.is_running() and child.status() != psutil.STATUS_ZOMBIE:
                raise RunnerError("仍有子进程未退出，请管理员核查资源。")


@asynccontextmanager
async def task_process(
    script: str,
    args: tuple[str, ...],
    *,
    env: dict[str, str],
    stdin: int | None,
    stdout: int,
    stderr: int,
) -> AsyncIterator[asyncio.subprocess.Process]:
    command, root = _task_command(script, args)
    launch = asyncio.create_task(asyncio.create_subprocess_exec(
        *command, cwd=root, env=env, stdin=stdin, stdout=stdout, stderr=stderr,
        start_new_session=os.name == "posix",
    ))
    try:
        process = await asyncio.shield(launch)
    except asyncio.CancelledError:
        await _stop_process(await launch)
        raise
    try:
        yield process
    finally:
        await _stop_process(process)


async def run_process(job_id: str, spec: ExperimentCommand, result_file: Path) -> None:
    env = _task_env(spec)
    if spec.replay is not None:
        replay = result_file.with_name("replay.json")
        replay.write_text(json.dumps(spec.replay), encoding="utf-8")
        env["A2E_REPLAY_FILE"] = str(replay)
    private_input = None
    if spec.adapter is not None:
        private_input = json.dumps({
            "adapter": spec.adapter.run_input(),
            "judge": spec.judge.judge_input() if spec.judge else None,
        }).encode()
    async with task_process(
        spec.script, (*spec.arguments, f"--result-file={result_file}"),
        env=env, stdin=subprocess.PIPE if private_input is not None else None,
        stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
    ) as process:
        _, stderr = await process.communicate(private_input)
        if process.returncode:
            logger.warning("Experiment job %s exited with code %s", job_id, process.returncode)
            raise RunnerError(_runner_error(stderr.decode("utf-8", errors="replace")))
