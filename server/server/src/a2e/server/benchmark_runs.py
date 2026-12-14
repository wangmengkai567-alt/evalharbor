"""Own workspace benchmark execution and its durable submission state."""

from __future__ import annotations

import asyncio
import json
import logging
import os
import shutil
import signal
import subprocess
import tempfile
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager, suppress
from dataclasses import dataclass, field
from hashlib import sha256
from pathlib import Path
from time import time
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, PositiveInt
from sqlalchemy import select, update
from strawberry.relay import GlobalID

from a2e.datetime_utils import normalize_datetime
from a2e.db.insertion.helpers import OnConflict, insert_on_conflict
from a2e.db.models import BenchmarkRunJob, DatasetVersion, Experiment
from a2e.server.api.types.node import from_global_id_with_expected_type
from a2e.server.benchmark_outcomes import MESSAGES, classify
from a2e.server.generated_adapters import GeneratedAdapter
from a2e.server.types import DbSessionFactory

logger = logging.getLogger(__name__)

WORKSPACE_RUN_OPTIONS = {"mmlu": ["agno", "langgraph"], "mmlu-pro": ["agno", "langgraph"]}
_ACTIVE = ("pending", "running")
_MAX_CONCURRENT_JOBS = 2
_JOB_TIMEOUT_SECONDS = 6 * 60 * 60
_HEARTBEAT_SECONDS = 4
_LEASE_SECONDS = 18
_INTERRUPTED_MESSAGE = "服务停止，实验已中断。可以重新发起实验。"


class RunRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    dataset: str
    agent: str
    n: PositiveInt | Literal["all"] = 1
    domain: str | None = None
    model: str | None = None
    api_base: str | None = Field(default=None, repr=False)
    api_key: str | None = Field(default=None, repr=False)


class GeneratedRunRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    dataset: str
    agent: str
    version_id: str = Field(min_length=1)
    n: Literal["all"] = "all"


ExperimentRunRequest = RunRequest | GeneratedRunRequest


@dataclass(frozen=True)
class ExperimentCommand:
    script: str
    arguments: tuple[str, ...]
    overrides: dict[str, str] = field(default_factory=dict, repr=False)
    version_id: str | None = None


def benchmark_command(request: RunRequest) -> ExperimentCommand:
    args = [f"--dataset={request.dataset}", f"--agent={request.agent}", f"--n={request.n}"]
    if request.domain:
        args.append(f"--domain={request.domain}")
    if request.model:
        args.append(f"--model={request.model}")
    overrides = {}
    if request.api_base:
        overrides["OPENAI_API_BASE"] = request.api_base
    if request.api_key:
        overrides["OPENAI_API_KEY"] = request.api_key
    return ExperimentCommand("run_experiment.py", tuple(args), overrides)


def generated_command(request: GeneratedRunRequest, adapter: GeneratedAdapter) -> ExperimentCommand:
    return ExperimentCommand(
        "run_generated_experiment.py",
        (
            f"--dataset-id={request.dataset}",
            f"--version-id={request.version_id}",
            f"--agent={adapter.entrypoint}",
            f"--adapter-id={request.agent}",
            f"--adapter-label={adapter.label}",
        ),
        version_id=request.version_id,
    )


def serialize_job(job: BenchmarkRunJob) -> dict[str, Any]:
    outcome = job.outcome
    if outcome is None and job.status not in _ACTIVE:
        outcome = "interrupted" if job.status == "interrupted" else "unknown"
    return {
        "id": job.id,
        "dataset": job.dataset,
        "version_id": job.dataset_version_id,
        "agent": job.agent,
        "n": job.n,
        "status": job.status,
        "outcome": outcome,
        "summary": job.summary,
        "message": job.message,
        "created_at": normalize_datetime(job.created_at),
        "experiment_id": job.experiment_id,
        "experiment_url": f"/?experimentId={job.experiment_id}" if job.experiment_id else None,
    }


async def register_job(
    db: DbSessionFactory, job_id: str, configuration: ExperimentRunRequest
) -> tuple[BenchmarkRunJob, bool]:
    fingerprint = sha256(configuration.model_dump_json().encode()).hexdigest()
    statement = insert_on_conflict(
        {
            "id": job_id,
            "request_fingerprint": fingerprint,
            "dataset": configuration.dataset,
            "dataset_version_id": (
                configuration.version_id if isinstance(configuration, GeneratedRunRequest) else None
            ),
            "agent": configuration.agent,
            "n": configuration.n,
            "status": "pending",
            "message": "实验已提交。",
            "lease_expires_at": time() + _LEASE_SECONDS,
        },
        table=BenchmarkRunJob,
        dialect=db.dialect,
        unique_by=("id",),
        constraint_name="pk_benchmark_run_jobs",
        on_conflict=OnConflict.DO_NOTHING,
    ).returning(BenchmarkRunJob)
    async with db() as session:
        created = (await session.scalars(statement)).one_or_none()
        if created is not None:
            return created, True
        existing = await session.get_one(BenchmarkRunJob, job_id)
        if existing.request_fingerprint != fingerprint:
            raise ValueError("该提交标识已用于另一组实验参数。")
        return existing, False


async def read_jobs(
    db: DbSessionFactory, *, job_id: str | None = None, limit: int | None = None
) -> list[BenchmarkRunJob]:
    query = select(BenchmarkRunJob).order_by(
        BenchmarkRunJob.created_at.desc(), BenchmarkRunJob.id.desc()
    )
    if job_id is not None:
        query = query.where(BenchmarkRunJob.id == job_id)
    if limit is not None:
        # Always surface unfinished jobs, even when they are older than the recent-job limit.
        recent = query.with_only_columns(BenchmarkRunJob.id).limit(limit)
        query = query.where(
            BenchmarkRunJob.id.in_(recent) | BenchmarkRunJob.status.in_(_ACTIVE)
        )
    async with db() as session:
        jobs = list(await session.scalars(query))
        now = time()
        expired_ids = [
            job.id for job in jobs if job.status in _ACTIVE and job.lease_expires_at <= now
        ]
        if expired_ids:
            await session.execute(
                update(BenchmarkRunJob)
                .where(
                    BenchmarkRunJob.id.in_(expired_ids),
                    BenchmarkRunJob.status.in_(_ACTIVE),
                    BenchmarkRunJob.lease_expires_at <= now,
                )
                .values(status="interrupted", outcome="interrupted", message=_INTERRUPTED_MESSAGE)
            )
            jobs = list(await session.scalars(query.execution_options(populate_existing=True)))
        return jobs


async def _update_active(db: DbSessionFactory, job_id: str, **values: Any) -> bool:
    async with db() as session:
        updated = await session.scalar(
            update(BenchmarkRunJob)
            .where(
                BenchmarkRunJob.id == job_id,
                BenchmarkRunJob.status.in_(_ACTIVE),
                BenchmarkRunJob.lease_expires_at > time(),
            )
            .values(**values)
            .returning(BenchmarkRunJob.id)
        )
        return updated is not None


class BenchmarkRunTasks:
    def __init__(self, db: DbSessionFactory) -> None:
        self._db = db
        self._slots = asyncio.Semaphore(_MAX_CONCURRENT_JOBS)
        self._tasks: dict[str, asyncio.Task[None]] = {}

    def start(self, job_id: str, command: ExperimentCommand) -> None:
        task = asyncio.create_task(_execute_job(self._db, job_id, command, self._slots))
        self._tasks[job_id] = task
        task.add_done_callback(lambda _: self._tasks.pop(job_id, None))

    async def stop(self) -> None:
        active = tuple(self._tasks.items())
        for _, task in active:
            task.cancel()
        await asyncio.gather(*(task for _, task in active), return_exceptions=True)
        for job_id, _ in active:
            await _update_active(
                self._db, job_id, status="interrupted", outcome="interrupted",
                message=_INTERRUPTED_MESSAGE,
            )


@asynccontextmanager
async def benchmark_run_tasks(db: DbSessionFactory) -> AsyncIterator[BenchmarkRunTasks]:
    runs = BenchmarkRunTasks(db)
    try:
        yield runs
    finally:
        await runs.stop()


class RunnerError(RuntimeError):
    """Only fixed, user-facing diagnostics may cross the job boundary."""


class VersionError(RunnerError):
    """The result cannot safely be associated with the selected version."""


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


async def _run_process(job_id: str, spec: ExperimentCommand, result_file: Path) -> None:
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


async def _run_with_slot(
    db: DbSessionFactory, job_id: str, command: ExperimentCommand,
    slots: asyncio.Semaphore, result_file: Path,
) -> None:
    async with slots:
        if not await _update_active(
            db, job_id, status="running", message="正在加载测试用例、运行智能体并计算评分。",
            lease_expires_at=time() + _LEASE_SECONDS,
        ):
            return
        await asyncio.wait_for(
            _run_process(job_id, command, result_file), timeout=_JOB_TIMEOUT_SECONDS
        )


def _read_result(path: Path, command: ExperimentCommand) -> dict[str, Any]:
    result = json.loads(path.read_text(encoding="utf-8"))
    if command.version_id is not None:
        actual = result.get("dataset_version_id")
        if not actual:
            raise VersionError("自建实验结果缺少测试集版本，无法关联结果。")
        if actual != command.version_id:
            # Never include arbitrary result-file contents in a job message.
            try:
                number = from_global_id_with_expected_type(
                    GlobalID.from_id(actual), "DatasetVersion"
                )
            except (TypeError, ValueError) as exc:
                raise VersionError("实验返回的测试集版本无效，与提交版本不一致。") from exc
            raise VersionError(f"实验返回的版本 #{number} 与提交版本不一致。")
    if not isinstance(result.get("experiment_id"), str) or not result["experiment_id"]:
        raise RunnerError("实验结果缺少实验编号。")
    return result


async def _verified_result(
    db: DbSessionFactory, path: Path, command: ExperimentCommand
) -> dict[str, Any]:
    result = _read_result(path, command)
    if command.version_id is None:
        return result
    try:
        row_id = from_global_id_with_expected_type(
            GlobalID.from_id(result["experiment_id"]), "Experiment"
        )
    except ValueError as exc:
        raise RunnerError("实验结果的实验编号无效。") from exc
    # A version uniquely identifies its owning dataset, verified at submission.
    async with db() as session:
        version = await session.scalar(
            select(DatasetVersion.id)
            .join(Experiment, Experiment.dataset_version_id == DatasetVersion.id)
            .where(Experiment.id == row_id, Experiment.dataset_id == DatasetVersion.dataset_id)
        )
    if version is None:
        raise VersionError("无法核实已保存实验的测试集和版本，已取消结果关联。")
    if str(GlobalID("DatasetVersion", str(version))) != command.version_id:
        raise VersionError(f"已保存实验的版本 #{version} 与提交版本不一致。")
    return result


async def _execute_job(
    db: DbSessionFactory, job_id: str, command: ExperimentCommand, slots: asyncio.Semaphore
) -> None:
    with tempfile.TemporaryDirectory(prefix="a2e-run-") as work:
        path = Path(work) / "result.json"
        worker = asyncio.create_task(_run_with_slot(db, job_id, command, slots, path))
        try:
            # Renew pending jobs too. Only actual execution consumes the batch budget.
            experiment_id = None
            while not worker.done():
                done, _ = await asyncio.wait([worker], timeout=_HEARTBEAT_SECONDS)
                if not done and experiment_id is None and path.is_file():
                    # record_creation publishes the identity before the first run is saved.
                    experiment_id = (await _verified_result(db, path, command))["experiment_id"]
                if not done and not await _update_active(
                    db, job_id, lease_expires_at=time() + _LEASE_SECONDS,
                    experiment_id=experiment_id,
                ):
                    return
            worker.result()
            result = await _verified_result(db, path, command)
            summary = result["summary"]
            outcome = classify(summary)
            if (
                summary["recorded"] + summary["missing"] != summary["planned"]
                or summary["succeeded"] + summary["failed"] + summary["unknown"]
                != summary["recorded"]
                or not 0 <= summary["valid"] <= summary["persisted"] <= summary["recorded"]
            ):
                raise RunnerError("实验运行和评分数量不一致。")
            if outcome != result["outcome"] or bool(result["error"]) != (outcome != "complete"):
                raise RunnerError("实验结果与运行摘要不一致。")
            await _update_active(
                db, job_id, status="done" if outcome == "complete" else "error",
                outcome=outcome, summary=summary, message=MESSAGES[outcome],
                experiment_id=result["experiment_id"],
            )
            return
        except asyncio.CancelledError:
            await _finish_failure(db, job_id, command, path, _INTERRUPTED_MESSAGE, "interrupted")
            raise
        except TimeoutError:
            message = "实验超过批次时间限制，已停止执行。"
        except RunnerError as exc:
            message = str(exc)
        except Exception as exc:
            logger.warning("Experiment job %s failed (%s)", job_id, type(exc).__name__)
            message = "无法核对评测运行器返回的实验结果。"
        finally:
            if not worker.done():
                worker.cancel()
            await asyncio.gather(worker, return_exceptions=True)
        await _finish_failure(db, job_id, command, path, message, "unknown")


async def _finish_failure(
    db: DbSessionFactory, job_id: str, command: ExperimentCommand, path: Path,
    message: str, outcome: str,
) -> None:
    experiment_id = None
    try:
        experiment_id = (await _verified_result(db, path, command))["experiment_id"]
    except VersionError as exc:
        message = str(exc)
    except (OSError, ValueError, RunnerError, AttributeError):
        pass
    await _update_active(
        db, job_id, status="interrupted" if outcome == "interrupted" else "error",
        outcome=outcome, message=message, experiment_id=experiment_id,
    )
