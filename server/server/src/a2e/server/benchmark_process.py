"""Run the registry and experiments with a restricted environment and process cleanup."""

from __future__ import annotations

import asyncio
import json
import logging
import os
import shutil
import signal
import subprocess
from contextlib import suppress
from pathlib import Path
from typing import Any

from a2e.server.benchmark_commands import ExperimentCommand

logger = logging.getLogger(__name__)


class RunnerError(RuntimeError):
    """Only fixed, user-facing diagnostics may cross the job boundary."""


def _task_env(spec: ExperimentCommand | None = None) -> dict[str, str]:
    # The service already loaded its .env. Never pass the whole server environment.
    names = {
        "PATH", "PATHEXT", "SYSTEMROOT", "WINDIR", "COMSPEC", "TEMP", "TMP", "TMPDIR",
        "USERPROFILE", "HOME", "LOCALAPPDATA", "APPDATA", "LANG", "UV_CACHE_DIR",
        "UV_PYTHON_INSTALL_DIR", "SSL_CERT_FILE", "REQUESTS_CA_BUNDLE",
    }
    if spec:
        names.update({
            "A2E_API_KEY", "A2E_CLIENT_HEADERS", "A2E_HOST", "A2E_PORT", "A2E_HOST_ROOT_PATH",
            "A2E_COLLECTOR_ENDPOINT", "OTEL_EXPORTER_OTLP_ENDPOINT", "A2E_MODEL",
            "OPENAI_API_KEY", "OPENAI_API_BASE", "A2E_MAX_TURNS", "A2E_MAX_STEPS",
            "A2E_MAX_TOKENS", "A2E_LLM_TIMEOUT", "A2E_RUN_DEADLINE", "A2E_AGNO_DEADLINE",
            "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY",
        })
        if spec.version_id is not None:
            names.update({"A2E_DATASET_JUDGE_MODEL", "A2E_KB_IDS", "A2E_KB_ACCESS_TOKEN"})
        else:
            names.update({
                "HF_HOME", "HF_ENDPOINT", "HF_HUB_OFFLINE", "HF_DATASETS_CACHE", "HF_TOKEN",
                "A2E_LEGACY_RUN_ROOT", "A2E_SANDBOX_CLEANUP", "DOCKER_HOST",
            })
            if "--agent=claude-sdk" in spec.arguments:
                names.update({"ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL"})
    env = {key: os.environ[key] for key in names if key in os.environ}
    if spec:
        env.update(spec.overrides)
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


def read_registry() -> dict[str, Any]:
    command, root = _task_command("run_experiment.py", ("--list",))
    completed = subprocess.run(
        command,
        cwd=root,
        env=_task_env(),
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
    if "a2e_dataset_judge_model must differ" in diagnostic:
        return "判分模型须与测试集生成模型不同。请修改 A2E_DATASET_JUDGE_MODEL。"
    if "rubric grading requires a2e_dataset_judge_model" in diagnostic:
        return "此版本包含自由回答用例，请在服务端配置独立的判分模型。"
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
    try:
        await asyncio.wait_for(process.wait(), timeout=4)
    except TimeoutError:
        with suppress(ProcessLookupError):
            if os.name == "nt":
                process.kill()
            else:
                os.killpg(process.pid, signal.SIGKILL)
        await process.wait()


async def run_process(job_id: str, spec: ExperimentCommand, result_file: Path) -> None:
    command, root = _task_command(spec.script, (*spec.arguments, f"--result-file={result_file}"))
    process = await asyncio.create_subprocess_exec(
        *command,
        cwd=root,
        env=_task_env(spec),
        stdout=subprocess.DEVNULL,
        stderr=asyncio.subprocess.PIPE,
        start_new_session=os.name == "posix",
    )
    try:
        _, stderr = await process.communicate()
        if process.returncode:
            logger.warning("Experiment job %s exited with code %s", job_id, process.returncode)
            raise RunnerError(_runner_error(stderr.decode("utf-8", errors="replace")))
    finally:
        await _stop_process(process)
