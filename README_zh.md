# EvalHarbor

[English](README.md) · [MIT 许可证](LICENSE)

**EvalHarbor 是一个可视化智能体评测平台。** 通过 Web 控制台准备测试集、运行实验、查看模型与工具的调用轨迹，并比较不同智能体框架、模型或测试集版本下的评测结果。

## 核心功能

| 场景 | 网页操作 |
| --- | --- |
| 准备测试集 | 导入 JSON 或 JSONL，也可用已配置的模型生成用例。审核后发布版本，后续实验可复用指定版本。 |
| 运行与管理实验 | 通过已注册的适配器评测外部智能体，或为内置基准选择框架和模型。查看进度、取消任务，或重试失败及缺失项。 |
| 查看轨迹与评分 | 打开指定样本和运行次数，检查模型与工具调用。查看主评分，或对已保存的结果补充可用的扩展评测。 |
| 对比与分享结果 | 核对配置差异、配对样本、评分覆盖率和资源用量。可从对比页跳转到运行轨迹，并导出 CSV 明细或可打印的 HTML 报告。 |

## 快速开始

安装 [uv](https://docs.astral.sh/uv/)、Node.js 和 pnpm。在仓库根目录运行以下命令。

### Windows PowerShell

```powershell
uv sync --project server --frozen --all-packages
uv sync --project task --frozen --all-packages
pnpm.cmd --dir ui install --frozen-lockfile
pnpm.cmd --dir ui build
uv run --project server --frozen --no-sync a2e serve
```

### Linux 和 macOS

```bash
bash scripts/start.sh
```

启动后打开 [http://localhost:6006](http://localhost:6006)。启动控制台无需 `.env` 文件。

### 评测外部智能体

通过适配器向外部智能体发送测试用例，并评估其返回结果。固定答案测试集可以直接评分，自由回答用例可使用裁判模型。

1. 将适配器安装到任务执行环境，并在服务端的 `A2E_GENERATED_DATASET_ADAPTERS` 中注册其 Python `module:factory` 入口。在「系统设置 → 智能体适配器」确认适配器可用。已有注册项如含有 `accepts_model`，请删除该字段。
2. 在「测试集管理 → 导入文件」导入并发布测试集。打开「历史版本」，选择版本并点击「运行此版本」。
3. 选择智能体适配器并预览实验。如果版本包含按规则判分的自由回答用例，需要另选裁判模型。导入固定答案用例即可直接运行，无需配置生成模型或裁判模型。
4. 在「实验管理」打开完成的实验，查看评分和已记录的轨迹。勾选多场实验可比较结果并导出报告。

### 运行内置基准

运行内置基准前，为服务端的基准执行器设置 `A2E_MODEL`、`OPENAI_API_BASE` 和 `OPENAI_API_KEY`。如果变量保存在本地 `.env` 中，可在 PowerShell 命令的 `a2e serve` 前加上 `--env-file .env`。Bash 脚本会加载已有的 `.env`。

进入「评测任务」，选一项可运行的基准，再选择框架和样本数并提交。

可从网页运行的基准取决于模型、数据和运行环境。需要沙盒的基准通过[沙盒脚本](task/run_sandbox_experiment.sh)运行。参见[基准配置说明](task/datasets/README.md)。

## 开发与自动化

- `ui/` 提供 React 控制台。[前端开发](ui/README.md)
- `server/` 提供网页和 API，保存实验、轨迹与评分。
- `task/` 运行基准和智能体适配器。[批量实验](task/CAMPAIGNS.md)
- `monitor/` 采集 OpenTelemetry 和 OpenInference 轨迹。[观测埋点](monitor/README.md)
- `eval/` 提供针对已保存运行与轨迹的评测器。[评测命令行](eval/README.md)

## 许可证与致谢

EvalHarbor 使用 [MIT 许可证](LICENSE)。项目基于 [A²E](https://github.com/datamllab/A2E)，并借鉴了 [OpenInference](https://github.com/Arize-ai/openinference) 和 [Phoenix](https://github.com/Arize-ai/phoenix)。使用原始评测引擎开展研究时，可引用 [A²E 论文](https://arxiv.org/abs/2608.07346)。
