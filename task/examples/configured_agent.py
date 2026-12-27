"""Execute the JSON task contract used by the generic agent interfaces."""

import asyncio
import json
import os
import shutil
import subprocess
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import httpx
from ageneval.task.core import AgentRunner, TaskInput, TaskTrace, ToolCall
from ageneval.task.orchestrator.process import terminate_process
from kb_mywmk_agent import KnowledgeBaseAgent

MAX_RESPONSE_BYTES = 1_000_000


class AgentExecutionError(RuntimeError):
    """A fixed diagnostic that is safe to record with a case."""


def _task_data(task: TaskInput) -> dict[str, Any]:
    return {
        "task_id": task.task_id, "instruction": task.instruction, "initial_state": task.initial_state,
    }


def _trace(task: TaskInput, name: str, response: bytes | bytearray) -> TaskTrace:
    try:
        data = json.loads(response)
        if not isinstance(data, dict) or not isinstance(data.get("answer"), str):
            raise ValueError
        calls = data.get("tool_calls", [])
        if not isinstance(calls, list):
            raise ValueError
        tools = tuple(
            ToolCall(
                name=call["name"], arguments=call.get("arguments", {}),
                result=call.get("result"), error=call.get("error"),
            )
            for call in calls
            if isinstance(call, dict) and isinstance(call.get("name"), str)
            and isinstance(call.get("arguments", {}), dict)
            and (call.get("error") is None or isinstance(call["error"], str))
        )
        if len(tools) != len(calls):
            raise ValueError
        raw: dict[str, Any] = {
            "tool_observation": {
                "scope": "agent", "complete": data.get("tool_calls_complete") is True,
                "source": name,
            },
        }
        if isinstance(data.get("final_state"), dict):
            raw["final_state"] = data["final_state"]
        tokens = data.get("total_token_usage")
        if type(tokens) is int and tokens >= 0:
            raw["total_token_usage"] = tokens
        turns = data.get("turns")
        return TaskTrace(
            task_id=task.task_id, agent_name=name, status="ok",
            turns=turns if type(turns) is int and turns >= 0 else 0,
            final_answer=data["answer"], tool_calls=tools, raw=raw,
        )
    except (ValueError, UnicodeError, RecursionError):
        raise AgentExecutionError("智能体结果必须是包含文本 answer 的 JSON 对象。") from None


@dataclass(frozen=True)
class HttpAgent(AgentRunner):
    url: str
    token: str | None = field(repr=False)
    name: str = "http"

    async def run(self, task: TaskInput) -> TaskTrace:
        headers = {"Authorization": f"Bearer {self.token}"} if self.token else {}
        try:
            async with httpx.AsyncClient(timeout=httpx.Timeout(110, connect=10)) as client:
                async with client.stream("POST", self.url, json=_task_data(task), headers=headers) as response:
                    response.raise_for_status()
                    payload = bytearray()
                    async for chunk in response.aiter_bytes():
                        payload.extend(chunk)
                        if len(payload) > MAX_RESPONSE_BYTES:
                            raise AgentExecutionError("智能体返回内容超过 1 MB。")
        except httpx.TimeoutException:
            raise TimeoutError from None
        except httpx.HTTPStatusError as exc:
            raise AgentExecutionError(
                f"智能体接口返回 HTTP {exc.response.status_code}。",
            ) from None
        except httpx.HTTPError:
            raise AgentExecutionError("无法连接智能体接口。") from None
        return _trace(task, self.name, payload)


def _local_env() -> dict[str, str]:
    names = {
        "PATH", "PATHEXT", "SYSTEMROOT", "WINDIR", "COMSPEC", "TEMP", "TMP", "TMPDIR", "HOME",
        "USERPROFILE", "LOCALAPPDATA", "APPDATA", "LANG", "UV_CACHE_DIR", "UV_PYTHON_INSTALL_DIR",
        "SSL_CERT_FILE", "REQUESTS_CA_BUNDLE", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY",
    }
    return {**{key: os.environ[key] for key in names if key in os.environ}, "PYTHONUTF8": "1"}


@dataclass(frozen=True)
class LocalAgent(AgentRunner):
    workdir: str
    argv: tuple[str, ...]
    name: str = "command"

    async def run(self, task: TaskInput) -> TaskTrace:
        payload = json.dumps(_task_data(task), allow_nan=False).encode()
        try:
            process = await asyncio.create_subprocess_exec(
                *self.argv, cwd=self.workdir, env=_local_env(),
                stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
                stderr=subprocess.DEVNULL, start_new_session=os.name == "posix",
                **({"creationflags": subprocess.CREATE_NO_WINDOW} if os.name == "nt" else {}),
            )
        except OSError:
            raise AgentExecutionError("无法启动本地智能体。请检查项目目录及启动方式。") from None
        assert process.stdin is not None and process.stdout is not None

        async def send() -> None:
            try:
                process.stdin.write(payload)
                await process.stdin.drain()
            except (BrokenPipeError, ConnectionResetError):
                pass
            finally:
                process.stdin.close()

        writer = asyncio.create_task(send())
        try:
            try:
                await process.stdout.readexactly(MAX_RESPONSE_BYTES + 1)
            except asyncio.IncompleteReadError as exc:
                response = exc.partial
            else:
                raise AgentExecutionError("智能体返回内容超过 1 MB。")
            await writer
            if await process.wait():
                raise AgentExecutionError("本地智能体执行失败。请检查入口和项目依赖。")
            return _trace(task, self.name, response)
        finally:
            try:
                await terminate_process(process, grace_seconds=4)
            finally:
                writer.cancel()
                await asyncio.gather(writer, return_exceptions=True)


def configured_agent(settings: dict[str, Any]) -> AgentRunner:
    kind = settings["kind"]
    if kind == "knowledge_base":
        return KnowledgeBaseAgent(tuple(settings["knowledge_base_ids"]), settings["access_token"])
    if kind == "http":
        return HttpAgent(settings["url"], settings["access_token"])
    workdir = settings["workdir"]
    if kind == "python":
        uv = shutil.which(os.environ.get("UV", "uv"))
        if uv is None:
            raise AgentExecutionError("找不到本地 Python 智能体使用的 uv。")
        helper = Path(__file__).with_name("local_agent_function.py").resolve()
        argv = (
            uv, "run", "--project", workdir, "--no-sync", "--offline", "python", str(helper),
            settings["script"], settings["function"],
        )
        return LocalAgent(workdir, argv, name="python")
    if kind == "command":
        return LocalAgent(workdir, tuple(settings["argv"]))
    raise AgentExecutionError("未知的智能体接入方式。")
