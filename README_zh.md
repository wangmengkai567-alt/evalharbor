# EvalHarbor

[English](README.md) · [MIT 许可证](LICENSE)

**EvalHarbor 是一个可视化智能体评测平台。** 通过 Web 控制台准备测试集、运行实验、查看模型与工具的调用轨迹，并比较不同智能体框架、模型或测试集版本下的评测结果。

## 核心功能

| 场景 | 网页操作 |
| --- | --- |
| 准备测试集 | 导入 JSON 或 JSONL，也可用已配置的模型生成用例。审核后发布版本，后续实验可复用指定版本。 |
| 运行与管理实验 | 选择基准、智能体框架、模型、样本数和运行预算。查看进度、取消任务，或重试失败及缺失项。 |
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

启动后打开 [http://localhost:6006](http://localhost:6006)。

### 配置评测所需的模型凭据

在服务端设置 `A2E_SECRET`，然后在「系统设置 → 模型配置」保存要用于生成测试用例或裁判评分的模型。生成用例时选择「测试集生成模型」。运行含自由回答用例的自建测试集时选择「裁判模型」，固定答案用例可直接评分。

### 评测外部智能体

在「系统设置 → 智能体适配器」添加 `kb.mywmk.website` 配置，填写显示名称、知识库 ID 和访问令牌。多个评测目标可以分别保存配置。配置和加密后的令牌存入数据库。原先通过环境变量注册的适配器需要在网页重新添加。

发布自建测试集后，在「运行测试」中选择测试集版本和已启用的适配器。含自由回答用例的版本还需要选择裁判模型。

### 运行第一场网页评测

1. 运行内置基准前，在启动服务的环境中设置 `A2E_MODEL`、`OPENAI_API_BASE` 和 `OPENAI_API_KEY`。如果变量保存在 `.env` 中，可在 PowerShell 启动命令的 `a2e serve` 前加上 `--env-file .env`。Bash 脚本会自动加载已有的 `.env`。
2. 在「评测任务」选择标记为可运行的基准，点击「运行测试」。选择受支持的框架，先用少量样本，核对参数后提交。
3. 在「实验管理」打开完成的实验，选择样本和运行次数，查看评分及执行轨迹。
4. 运行第二场实验后，在历史实验中勾选两场并打开「对比分析」。核对配置差异、筛选样本并导出报告。评分差值只使用所有选中实验均有有效评分且评分口径可比的配对样本。

可从网页运行的基准取决于模型、数据和运行环境。需要沙盒的基准通过[沙盒脚本](task/run_sandbox_experiment.sh)运行。参见[基准配置说明](task/datasets/README.md)。

## 开发与自动化

- `ui/` 提供 React 控制台。[前端开发](ui/README.md)
- `server/` 提供网页和 API，保存实验、轨迹与评分。
- `task/` 运行基准和智能体适配器。[批量实验](task/CAMPAIGNS.md)
- `monitor/` 采集 OpenTelemetry 和 OpenInference 轨迹。[观测埋点](monitor/README.md)
- `eval/` 提供针对已保存运行与轨迹的评测器。[评测命令行](eval/README.md)

## 许可证与致谢

EvalHarbor 使用 [MIT 许可证](LICENSE)。项目基于 [A²E](https://github.com/datamllab/A2E)，并借鉴了 [OpenInference](https://github.com/Arize-ai/openinference) 和 [Phoenix](https://github.com/Arize-ai/phoenix)。使用原始评测引擎开展研究时，可引用 [A²E 论文](https://arxiv.org/abs/2608.07346)。
