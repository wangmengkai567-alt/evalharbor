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
uv sync --project server --frozen --all-packages
uv sync --project task --frozen --all-packages
pnpm.cmd --dir ui install --frozen-lockfile
pnpm.cmd --dir ui build
uv run --project server --frozen --no-sync a2e serve
```

### Linux and macOS

```bash
bash scripts/start.sh
```

Open [http://localhost:6006](http://localhost:6006). The Web console starts without a `.env` file, and the HTTP listener defaults to `127.0.0.1`.

To save model API keys or external agent access tokens, set `A2E_SECRET` to a persistent, randomly generated secret in the server environment. For example, generate one with `uv run --project server --frozen --no-sync python -c "import secrets; print(secrets.token_hex(32))"`. Load the same secret on each restart. Rotate API keys saved before configuring `A2E_SECRET` and enter the replacements in model settings.

For remote deployments, explicitly configure `A2E_HOST`, enable `A2E_ENABLE_AUTH=true`, and serve the console over HTTPS. Set `A2E_DEFAULT_ADMIN_INITIAL_PASSWORD` before initializing a new database and sign in as an administrator to manage model and adapter configurations.

### Evaluate an external agent

EvalHarbor sends test cases to an external agent through its adapter and evaluates the returned results. Save a generator profile in **系统设置 → 模型配置** (Settings → Model configuration) before generating cases there. Fixed-answer datasets can be scored directly. Rubric-based cases require a saved judge profile.

1. Under **系统设置 → 智能体适配器** (Settings → Agent adapters), add a `kb.mywmk.website` configuration with a display name, comma-separated knowledge base IDs, and an access token. Save multiple configurations there to evaluate different knowledge bases. EvalHarbor stores the configurations and encrypted tokens in the database. Recreate any old environment-based registrations in this screen.
2. Under **测试集管理 → 导入文件** (Datasets → Import file), import and publish your dataset. Open **历史版本** (Version history), choose a version, and select **运行此版本** (Run this version).
3. Select the agent adapter and preview the run. A judge profile is required if that version contains answers graded against a rubric. Imported fixed-answer datasets can run without a generator or judge profile.
4. Open the finished experiment under **实验管理** (Experiments) and review scores and any recorded traces. Select multiple experiments to compare results or export a report.

### Run a built-in benchmark

Configure `A2E_MODEL`, `OPENAI_API_BASE`, and `OPENAI_API_KEY` in the server's environment for the built-in runner. If you keep these variables in a local `.env` file, add `--env-file .env` before `a2e serve` in the PowerShell command. The Bash script loads an existing `.env` file automatically.

Under **评测任务** (Evaluation tasks), choose a runnable benchmark, then select a framework and sample count before submitting.

Which benchmarks can run in the Web console depends on the model, data, and execution environment. Benchmarks requiring a sandbox use the [sandbox runner](task/run_sandbox_experiment.sh). See [benchmark configuration](task/datasets/README.md).

## Development and automation

- `ui/` hosts the React console. [Frontend development](ui/README.md)
- `server/` serves the console and API and stores experiments, traces, and scores.
- `task/` runs benchmarks and agent adapters. [Batch experiments](task/CAMPAIGNS.md)
- `monitor/` captures OpenTelemetry and OpenInference traces. [Instrumentation](monitor/README.md)
- `eval/` provides evaluators for saved runs and traces. [Evaluation CLI](eval/README.md)

## License and acknowledgements

EvalHarbor is distributed under the [MIT License](LICENSE). The project builds on [A²E](https://github.com/datamllab/A2E) and draws on [OpenInference](https://github.com/Arize-ai/openinference) and [Phoenix](https://github.com/Arize-ai/phoenix). For research using the original evaluation engine, see the [A²E paper](https://arxiv.org/abs/2608.07346).
