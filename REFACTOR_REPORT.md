# EvalHarbor 重构报告

基线 `170abdc`，工作分支 `codex/evalharbor-refactor`。

## 调用链与接口审计

| 入口 | 实际调用链 |
| --- | --- |
| Web 控制台 | `ui/src/App.tsx` 和各页面经 `ui/src/api/` 请求 REST。模型和 Agent 的写请求进入 `a2e.py`，使用模型配置、适配器和加密服务。 |
| 测试集 | `generated_datasets.py` 处理生成、导入预览、审核发布、版本详情和导出，使用 `a2e.db.insertion.dataset` 写入数据集版本与样本修订。Agent 通过绑定的版本选择运行数据。 |
| 内置基准 / 外部 Agent | `a2e.py` 验证预览、配置和预算，`benchmark_runs.py` 持久化任务并调度。运行器通过独立 task uv 环境执行 `web_registry.py`、`run_experiment.py` 或 `run_generated_experiment.py`，下游按注册表和导入路径装配 loader、Agent、适配器及主评分器。批量运行另由 `scripts/run_campaign.sh` 进入 task orchestrator。 |
| 轨迹与评分 | `ageneval-task-core` 按框架加载 OpenInference 埋点，经 OTLP 写入服务端。任务通过 Python SDK 写入实验、运行和评分。扩展评分由 `extension_plans.py` 读取运行与证据并加载 `eval/core/web_evaluation.py`，`extension_jobs.py` 按运行保存评分及进度。CLI 也可使用 `eval/scripts/run_eval.py` 补评。 |
| 结果与报告 | `/v1/workspace` 和实验 JSON/CSV 路由按数据库版本与运行组装结果，项目 spans 供轨迹查看。对比页面按计划样本配对，调用 `comparisonReport.ts` 导出 CSV 和 HTML。 |

| API 家族 | 调用者和保留依据 |
| --- | --- |
| `a2e.py` | 控制台调用模型、适配器、能力、运行、任务及扩展评测路由。Python SDK 与运行器调用实验 outcome。底层注册表还可通过 `/v1/registry` 读取。 |
| `datasets`、`generated_datasets`、`experiments`、`experiment_runs`、`experiment_evaluations` | 控制台读写版本与结果。SDK 及运行器读样本、创建实验、保存运行和评分。保留下载与未完成项查询。 |
| `projects`、`spans`、`traces`、`sessions`、`annotations`、`annotation_configs`、`documents` | 控制台读 spans。SDK 提供项目、会话、轨迹和标注操作，OTLP HTTP/gRPC 进入轨迹入库队列。 |
| `prompts`、`users`、`secrets` | Python SDK 提示词资源及服务端管理接口。仓库没有足够证据确认部署侧调用量，保留。 |
| GraphQL | schema 仍注册查询、变更和订阅，内含管理、数据集、实验、轨迹及 Playground。dataloader 在 resolver 上下文中使用，REST 和 SDK 还依赖 GlobalID 及共享类型。保留 schema、类型、授权与 loader。GraphQL 与 REST 共用 ID 解析和底层数据库工具。 |
| v1 以外 | 版本探测、就绪和健康检查供 SDK 与部署使用。认证、LDAP、OAuth 和 Chat 路由按配置挂载。FastAPI、GraphQL 扩展和 gRPC 拦截器可动态加载。 |

## 按优先级实施的改动

| 风险 | 涉及范围 | 依据与措施 |
| --- | --- | --- |
| 低 | REST、Python SDK | 历史提交 `0d54432` 已将 Web 从 `run-options` 迁到 `capabilities.options`，当前 SDK、评测脚本和文档无该旧路由的消费者。删除 `GET /v1/run-options`。修复 SDK 的 `get_outcome` 仍访问旧 `/v1/a2e/` 前缀的问题，实验 ID 解析统一放在 `experiments/utils.py`。 |
| 低 | 空文件、评测脚本 | 删除空的 `eval/runs/install.sh`、`monitor/runs/install.sh` 和 `a2e/utilities/span_store.py`。删除只有 docstring 的 `eval/scripts/__init__.py`，解决 eval 路径加入 `sys.path` 后与根目录 `scripts.run_campaign_eval` 的包名冲突。 |
| 低 | React API | 模型、Agent、数据集、实验提交、扩展评分和重试共用 `client.ts` 的 JSON 传输和错误解析。继续传送运行确认与幂等请求头。普通实验 JSON 读取按服务端数组契约解析。 |
| 中 | 任务状态与子进程 | 任务索引、轮询和提交复用各自表的租约到期操作。保留执行状态与结果完整性两个字段。实验与主评分补评共用子进程启动、取消和退出清理，保留各自的输入、超时和诊断处理。 |
| 低 | 依赖与启动 | 移除服务端未直接导入的 SciPy 声明和 mypy 配置，scikit-learn 仍按锁文件解析 SciPy。Linux/macOS 启动脚本从锁文件安装 server、task 和 UI，省去未被服务进程消费的独立 eval 环境安装。 |
| 暂缓 | GraphQL、公开管理接口、monitor、沙箱 | 公开接口缺少部署消费者清单。monitor 源码含自有 SKILL span 语义及 Agno、CrewAI、Smolagents、LlamaIndex 等埋点定制，task 还按注册表动态导入这些模块。保留部署开关、历史迁移、许可证、沙箱与独立 SDK。 |

重构前，任务列表、任务读取和评分提交分别实现租约到期，实验与补评各自启动和清理子进程，前端每个请求模块自行构造 JSON 写请求。重构后，这些逻辑分别集中在现有任务生命周期、进程与 API Client 模块。数据库结构与运行快照的格式沿用基线。

## 规模对比

| 指标 | 重构前 | 重构后 |
| --- | ---: | ---: |
| 自有代码文件 | 921 | 917 |
| 自有代码物理行 | 173,180 | 173,148 |
| 仓库文件数，不含本报告 | 3,010 | 3,006 |
| REST v1 OpenAPI 路径 / 方法 | 77 / 96 | 76 / 95 |
| GraphQL Query / Mutation / Subscription 根字段 | 43 / 81 / 2 | 43 / 81 / 2 |
| Python 直接运行依赖声明 / 去重名称 | 285 / 103 | 284 / 102 |
| UI 运行依赖 / 开发依赖 | 2 / 6 | 2 / 6 |
| uv 锁定条目 server / task / eval / monitor | 373 / 553 / 117 / 125 | 373 / 553 / 117 / 125 |

自有代码按仓库中的源文件扩展名统计物理行，含注释和空行。第三方 OpenInference 源码按目录排除，保留其项目定制。其余排除项如下。

| 排除项 | 文件数 | 物理行前后 |
| --- | ---: | ---: |
| OpenInference 上游及定制 | 176 | 32,572 → 32,572 |
| Benchmark vendored 任务和 harness | 1,448 | 148,117 → 148,117 |
| 独立 Benchmark 数据 | 11 | 207,698 → 207,698 |
| 测试、测试 fixtures 和 cassettes | 239 | 50,242 → 50,242 |
| 生成代码及生成接口文件 | 27 | 1,617 → 1,617 |
| lockfile | 6 | 28,802 → 28,797 |

## 验收

- SDK、OTel 和评测库重点套件在基线及重构后均有 862 项通过，另有 6 skipped、2 xfailed、1 xpassed。
- task 与根目录现有测试使用独立临时目录运行。基线 156 项通过，1 项 Windows IPC 取消时序断言失败。重构后 157 项通过。
- Windows IPC 取消回归现在分别在启动确认前和隔离子进程启动后触发取消，逐项核对两种事件顺序、最终状态和许可释放。两个场景连续运行 16 轮均通过，task 与根目录回归共 158 项通过。
- `eval/test` 基线因脚本包名冲突收集失败，修复后 99 项通过。合并收集时 1,013 项通过，另有 Google Generative AI、Groq 和 Mistral 三个 SDK canary 因本地依赖或模块缺失而无法收集。这三个问题在基线已出现。
- 服务端源码 doctest 在独立基线副本与当前分支上结果相同，均为 5 项通过、10 项失败、1 项收集错误。问题涉及文档示例中的未定义变量、输出差异、AWS 配置和 Alembic 执行上下文。
- 修改涉及的 Python 文件通过 Ruff。全量后端 Ruff 有 6 个既有导入排序问题，task 全量检查有 36 个既有问题。TypeScript 检查、Vite 构建、Bash 启动脚本语法检查、四个 uv 锁文件校验及 `git diff --check` 通过。
- 使用临时 SQLite、缓存 MMLU、回环模型和 HTTP Agent 验证服务启动、Web 页面响应、GraphQL、生成与导入、版本发布和绑定、主评分、扩展评分、轨迹与工具调用、SDK outcome、失败重试、取消、两类租约过期和结果一致性。另以开启鉴权的服务验证未登录拦截、管理员登录登出及模型凭据的加密存储。
- 发布第二个测试集版本后复核原版本内容，并重新绑定原版本。用两场已保存实验运行前端配对计算与导出函数，验证生成的 CSV 和 HTML 均包含配对结果。

后续可先核对部署侧的 GraphQL、registry 和管理接口调用，再评估退役范围。完整 canary、文档示例、全量静态检查仍需处理。

## 部署验收补充

- Docker Desktop Linux 引擎 29.6.1 上使用仓库的沙箱运行器完成单条合成评测。验证了容器内执行、文件读写、评分、命令超时、禁网，以及正常结束和取消后移除容器。4 项既有沙箱测试通过。
- PostgreSQL 16.14 使用绑定回环地址的临时容器。空库迁移到当前 Alembic 版本后，经 API 导入数据集并读取版本、创建绑定版本的实验、保存标注和密钥。数据库迁移重跑成功，使用 `evalharbor serve` 启动服务后通过真实 HTTP 读取已有数据。
- OAuth 2.0／OIDC 使用回环测试提供方，验证发现文档、授权码、PKCE、ID Token 验签、拒绝无效 state，以及应用会话刷新和登出。
- LDAPS 使用本地 UnboundID 目录服务并开启证书校验，验证目录绑定、拒绝错误密码、组到角色映射、重复登录复用同一账户，以及会话刷新和登出。[目录服务文档](https://docs.ldap.com/ldap-sdk/docs/in-memory-directory-server.html)

本轮使用一次性容器、临时数据库和合成身份。生产 OAuth 提供方、企业 LDAP 目录及生产库原地升级仍需在各自部署环境验收。
