# EvalHarbor

[简体中文](README_zh.md) · [MIT License](LICENSE)

**EvalHarbor is a visual platform for evaluating AI agents.** Use the Web console to prepare test datasets, run experiments, inspect model and tool calls, and compare results across agent frameworks, models, or dataset versions.

## What you can do

| Workflow | In the Web console |
| --- | --- |
| Prepare test datasets | Import JSON or JSONL, or generate cases with a configured model. Review cases, publish a version, and reuse that version in future experiments. |
| Run and manage experiments | Use a registered external agent adapter, or choose a framework and model for a built-in benchmark. Track progress, cancel jobs, or retry failed or missing runs. |
| Inspect traces and scores | Open a sample and a specific repetition to inspect its model and tool calls. Review primary scores and run supported additional evaluations on saved results. |
| Compare and share results | Compare configuration differences, matched samples, scoring coverage, and resource usage. Open traces from the comparison and export CSV details or a printable HTML report. |

## Quick start

Install [uv](https://docs.astral.sh/uv/), Node.js, and pnpm. Run these commands from the repository root.

### Windows PowerShell

```powershell
uv sync --project server --frozen --all-packages --python 3.12
uv sync --project task --frozen --all-packages --python 3.12
pnpm.cmd --dir ui install --frozen-lockfile
pnpm.cmd --dir ui build
uv run --project server --frozen --no-sync evalharbor serve
```

### Linux and macOS

```bash
bash scripts/start.sh
```

Open [http://localhost:6006](http://localhost:6006). The Web console starts without a `.env` file, and the HTTP listener defaults to `127.0.0.1`.

To save model API keys or external agent access tokens, set `A2E_SECRET` to a persistent, randomly generated secret in the server environment. For example, generate one with `uv run --project server --frozen --no-sync python -c "import secrets; print(secrets.token_hex(32))"`. Load the same secret on each restart. Rotate API keys saved before configuring `A2E_SECRET` and enter the replacements in model settings.

For remote deployments, explicitly configure `A2E_HOST`, enable `A2E_ENABLE_AUTH=true`, and serve the console over HTTPS. Set `A2E_DEFAULT_ADMIN_INITIAL_PASSWORD` before initializing a new database and sign in as an administrator to manage model and adapter configurations.

If you set `A2E_SECRET` in the repository's `.env` file, start the server from the repository root with this command.

```powershell
uv run --project server --frozen --no-sync --env-file .env evalharbor serve
```

### Evaluate your agent from the Web console

Add an agent in **智能体评测** (Agent evaluation). Save its capabilities, tools, rules, and connection settings. Configure a generator profile in **系统设置 → 模型配置** (Settings → Model configuration), then generate, review, and publish cases from the agent's page. Publishing assigns that exact test version to the agent. **运行评测** runs the assigned version, and **复用测试集** assigns a previously published version, including one used by a compatible agent. Fixed-answer cases are scored directly. Rubric-based cases require a saved judge profile. Results appear in **实验管理** (Experiments).

| Connection | Contract |
| --- | --- |
| HTTP | Receives a JSON POST and returns a JSON object containing a text `answer`. Supports an optional Bearer token. |
| Local Python | Runs in the agent project's existing uv environment. The selected synchronous or asynchronous function receives the question string and returns text or the answer object. |
| Local command | Receives one JSON object on standard input and writes one answer object to standard output. Enter the executable followed by one argument per line. |
| Knowledge base | Uses the `kb.mywmk.website` protocol with knowledge base IDs and an access token. |

HTTP and commands receive `instruction` (text), `task_id` (text), and `initial_state` (object). The answer object can also include `final_state`, `tool_calls` (objects with `name`, optional `arguments` and `result`), `tool_calls_complete`, `turns`, and `total_token_usage`.

For local Python and commands, set `A2E_LOCAL_AGENT_ROOT` to the absolute parent directory of the trusted agent projects, then restart EvalHarbor. Configure and run those agents through the browser on the same computer as the service. Local programs use the service account's OS permissions and load any required agent credentials through the agent project. EvalHarbor stores agent settings and encrypted connection tokens in the database.

### Run a built-in benchmark

Configure `A2E_MODEL`, `OPENAI_API_BASE`, and `OPENAI_API_KEY` in the server's environment for the built-in runner. If you keep these variables in a local `.env` file, add `--env-file .env` before `evalharbor serve` in the PowerShell command. The Bash script loads an existing `.env` file automatically.

Under **评测任务** (Evaluation tasks), choose a runnable benchmark, then select a framework and sample count before submitting.

Which benchmarks can run in the Web console depends on the model, data, and execution environment. Benchmarks requiring a sandbox use the [sandbox runner](task/run_sandbox_experiment.sh). See [benchmark configuration](task/datasets/README.md).

## Development and automation

- `ui/` hosts the React console. [Frontend development](ui/README.md)
- `server/` serves the console and API and stores experiments, traces, and scores.
- `task/` runs benchmarks and agent adapters. [Batch experiments](task/CAMPAIGNS.md)
- `monitor/` captures OpenTelemetry and OpenInference traces. [Instrumentation](monitor/README.md)
- `eval/` provides evaluators for saved runs and traces. [Evaluation CLI](eval/README.md)

### Local checks

Run these commands from the repository root with Python 3.12. The task suite includes task tests, `eval/test` and the root `tests` directory. Run `monitor` and `eval/packages` integration suites separately with their package dependencies. Terminal-Bench verifiers run inside task containers.

```sh
uv sync --project task --locked --all-packages --python 3.12
uv run --directory task --frozen --no-sync python -m pytest -q
uv run --directory eval/packages/a2e-evals --project ../../../task --frozen --no-sync python -m pytest -q
uv sync --project server --locked --package a2e-server --group sdk-canary --python 3.12
uv run --directory server/server --project .. --frozen --no-sync python -m pytest -q
uv run --directory server/packages/a2e-client --project ../.. --frozen --no-sync python -m pytest -q
uv run --directory server/packages/a2e-client --project ../.. --frozen --no-sync python -m pytest -q tests/canary
```

## License and acknowledgements

EvalHarbor is distributed under the [MIT License](LICENSE). The project builds on [A²E](https://github.com/datamllab/A2E) and draws on [OpenInference](https://github.com/Arize-ai/openinference) and [Phoenix](https://github.com/Arize-ai/phoenix). For research using the original evaluation engine, see the [A²E paper](https://arxiv.org/abs/2608.07346).
