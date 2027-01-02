# EvalHarbor

[MIT 许可证](LICENSE)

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
uv sync --project server --frozen --all-packages --python 3.12
uv sync --project task --frozen --all-packages --python 3.12
pnpm.cmd --dir ui install --frozen-lockfile
pnpm.cmd --dir ui build
uv run --project server --frozen --no-sync evalharbor serve
```

### Linux 和 macOS

```bash
bash scripts/start.sh
```

启动后打开 [http://localhost:6006](http://localhost:6006)。 控制台默认监听 `127.0.0.1`。

### 配置评测所需的模型凭据

保存模型密钥或智能体访问令牌前，请在服务端设置并持久保存随机生成的 `A2E_SECRET`，每次重启使用同一密钥。若此前已保存模型 API 密钥，请轮换后重新录入。登录后进入「系统设置 → 模型配置」，按用途填写配置名称、OpenAI 兼容服务的 Base URL、API Key 和模型名。每个账号只能管理和调用自己的配置。升级前没有账号归属的配置保留在未启用登录的本地模式中，登录用户需要单独添加。

| 用途 | 在哪里使用 |
| --- | --- |
| 内置基准被测模型 | 在「评测任务」运行基准时选择，供所选框架执行样本。 |
| 测试集生成模型 | 在「智能体评测」生成用例时选择，需要支持 JSON 对象输出。 |
| 裁判模型 | 用于自由回答判分或需要模型的扩展指标。固定答案可直接评分。 |
| 知识库检索模型 | 从[知识库模型设置](https://kb.mywmk.website/model-settings)配置 Embedding，在个人工作区的知识库适配器中填写同一知识库账号的访问令牌。更换模型会重建文档向量。 |

普通成员需要在个人工作区接入自己的知识库，不能复用共享工作区管理员保存的知识库令牌。登录用户的评测不调用服务端的 Jev 凭据，相关配套指标会标记为跳过。

登录后仅支持页面列出的 HTTPS 服务域名（端口 443）。部署时可用 `A2E_WORKSPACE_REMOTE_HOSTS` 指定允许的域名，多个域名以逗号分隔，配置后替换默认列表。此变量同时控制个人工作区的外部 HTTP 智能体地址。

如果把 `A2E_SECRET` 写在仓库根目录的 `.env` 中，从仓库根目录用下面的命令启动服务。

```powershell
uv run --project server --frozen --no-sync --env-file .env evalharbor serve
```

远程部署时，设置 `A2E_HOST` 和 `A2E_ENABLE_AUTH=true`，并通过 HTTPS 提供控制台。在初始化新数据库前设置 `A2E_DEFAULT_ADMIN_INITIAL_PASSWORD`，普通成员可以管理自己的模型。启用自助注册和独立工作区时，另设 `A2E_ENABLE_PERSONAL_WORKSPACES=true` 和 `A2E_GRPC_PORT=0`。

### 在网页评测自己的智能体

在「智能体评测」添加智能体，填写接入方式、能力说明、工具和规则。在该智能体页面生成用例，审核发布后自动绑定到此次发布的版本。点击「运行评测」即可运行当前版本，「复用测试集」可绑定已有版本，适用于反复评测或在能力相近的智能体之间比较。结果在「实验管理」查看。

| 接入方式 | 调用约定 |
| --- | --- |
| HTTP 接口 | 接收 JSON POST 并返回含 `answer` 文本的 JSON 对象，可填写访问令牌。 |
| 本地 Python 函数 | 在 Agent 项目的 uv 环境中运行。同步或异步函数接收问题字符串，返回文本或含 `answer` 的对象。 |
| 本地命令 | 标准输入接收 JSON，标准输出返回含 `answer` 的 JSON 对象。可执行程序和参数逐行填写。 |
| 知识库接口 | 填写 `kb.mywmk.website` 的知识库 ID 和访问令牌。 |

HTTP 和本地命令收到的数据包含 `instruction`（问题）、`task_id`（用例编号）和 `initial_state`（初始状态）。如需评测工具调用或最终状态，可一并返回 `tool_calls`、`tool_calls_complete`、`final_state`、`turns` 和 `total_token_usage`。`tool_calls` 中的每项包含 `name`，也可包含 `arguments` 和 `result`。

本地 Python 和本地命令需要在 EvalHarbor 服务端将 `A2E_LOCAL_AGENT_ROOT` 设为存放可信 Agent 项目的绝对路径，重启后通过服务所在电脑的网页添加和运行。本地程序以服务进程的系统权限执行，所需凭据由智能体项目加载。智能体配置及加密的访问令牌保存在数据库。

### 运行第一场网页评测

1. 在「系统设置 → 模型配置」添加并启用被测模型。网页运行内置基准需要明确选择已保存的配置，不读取服务进程的 `A2E_MODEL`、`OPENAI_API_BASE` 或 `OPENAI_API_KEY`。
2. 在「评测任务」打开可运行的基准，点击「运行测试」，选择框架和被测模型。先用少量样本，预览并核对模型名称和版本后提交。重跑要求原配置仍启用且版本一致，否则需要新建实验。
3. 在「实验管理」打开完成的实验，选择样本和运行次数，查看评分及执行轨迹。
4. 运行第二场实验后，在历史实验中勾选两场并打开「对比分析」。核对配置差异、筛选样本并导出报告。评分差值只使用所有选中实验均有有效评分且评分口径可比的配对样本。

可从网页运行的基准取决于模型、数据和运行环境。需要沙盒的基准通过[沙盒脚本](task/run_sandbox_experiment.sh)运行。参见[基准配置说明](task/datasets/README.md)。

## 开发与自动化

- `ui/` 提供 React 控制台。[前端开发](ui/README.md)
- `server/` 提供网页和 API，保存实验、轨迹与评分。
- `task/` 运行基准和智能体适配器。[批量实验](task/CAMPAIGNS.md)
- `monitor/` 采集 OpenTelemetry 和 OpenInference 轨迹。[观测埋点](monitor/README.md)
- `eval/` 提供针对已保存运行与轨迹的评测器。[评测命令行](eval/README.md)

### 本地检查

从仓库根目录运行下列命令，使用 Python 3.12 和锁定的依赖。`task` 默认覆盖任务、`eval/test` 和根目录 `tests`。`monitor` 和 `eval/packages` 的集成测试按各包的依赖单独运行。Terminal-Bench 的验证脚本只在任务容器中运行。

```sh
uv sync --project task --locked --all-packages --python 3.12
uv run --directory task --frozen --no-sync python -m pytest -q
uv run --directory eval/packages/a2e-evals --project ../../../task --frozen --no-sync python -m pytest -q
uv sync --project server --locked --package a2e-server --group sdk-canary --python 3.12
uv run --directory server/server --project .. --frozen --no-sync python -m pytest -q
uv run --directory server/packages/a2e-client --project ../.. --frozen --no-sync python -m pytest -q
uv run --directory server/packages/a2e-client --project ../.. --frozen --no-sync python -m pytest -q tests/canary
```

## 许可证与致谢

EvalHarbor 使用 [MIT 许可证](LICENSE)。项目基于 [A²E](https://github.com/datamllab/A2E)，并借鉴了 [OpenInference](https://github.com/Arize-ai/openinference) 和 [Phoenix](https://github.com/Arize-ai/phoenix)。使用原始评测引擎开展研究时，可引用 [A²E 论文](https://arxiv.org/abs/2608.07346)。
