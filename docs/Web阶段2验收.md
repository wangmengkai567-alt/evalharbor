# Web 阶段 2 · 基准与框架可运行范围

2026-12-15，基线 `c085c50` 加本阶段工作区变更。W02 在本地隔离环境通过。实际可用数量取决于部署环境和被测模型配置。

## 页面与接口

- 「评测任务」提供全部基准、可运行、有历史实验三种筛选，支持搜索和按年份浏览。打开基准详情可查看运行 ID、主评分器、数据来源、框架兼容性与处理建议。点击「刷新状态」可重新读取服务端条件。注册表故障时显示「状态待确认」和「重试」，历史结果仍可访问。
- `GET /v1/a2e/capabilities` 在 task 环境读取注册表，返回 `benchmarks`、`agents`、`model_ready`、`guidance` 和 `options`。每个组合分别列出是否已验证、当前是否可运行及阻断原因。`GET /v1/a2e/run-options` 返回同一计算过程的 `options`。原 `GET /v1/a2e/registry` 保持注册项清单并附加环境元数据。
- `POST /v1/a2e/run-experiment` 在创建内置实验任务前重新检查组合、样本上限、模型版本与凭据。自建测试集继续走独立的适配器和版本校验。未建立托管配置时，已有 API 客户端可按阶段 1 的服务端配置方式提交已验证组合。网页只列出可选择有效配置的组合。
- 运行 ID 按注册表使用 `gdpval-aa`、`tau2` 和 `tau3`。原 `gdpval`、`tau2-bench`、`tau3-bench` 作为历史别名参与匹配，数据库原标识不变。CLI 的 27 个注册名含别名、PersistBench 和 Terminal-Bench 2，不直接作为网页目录数量。
- 本阶段未修改数据库结构。先部署配套的 task 代码、服务端与前端构建，再重启服务加载新资源清单。回滚时暂停新提交，等待在途任务结束，恢复上一阶段配套版本。无需迁移历史实验。

## 可运行范围

本次环境有 23 项、9 个框架、207 个组合状态，3 个基准可运行，共 6 个组合。下表的条数为本机可加载的样本总量。没有列出的组合均未开放。新增组合需要实际完成网页提交、主评分与结果读取，再更新服务端已验证清单。

| 运行 ID | 主评分器 | 已验证框架或本机限制 |
| --- | --- | --- |
| `humaneval` | `humaneval_pass` | 执行生成代码需隔离，缺少缓存 |
| `swe-bench-lite` | `swe_resolved` | 需要沙盒，未开放 |
| `swe-bench-verified` | `swe_resolved` | 需要沙盒，未开放 |
| `swe-bench-pro` | `swe_resolved` | 需要沙盒，未开放 |
| `agieval` | `mc_letter` | 缺少本地缓存 · hails/agieval-aqua-rat / default / test |
| `arc-challenge` | `mc_letter` | 缺少本地缓存 · allenai/ai2_arc / ARC-Challenge / test |
| `bbh` | `exact_match` | 缺少本地缓存 · lukaemon/bbh / boolean_expressions / test |
| `commonsenseqa` | `mc_letter` | 缺少本地缓存 · tau/commonsense_qa / default / validation |
| `gsm8k` | `numeric_match` | 缺少本地缓存 · openai/gsm8k / main / test |
| `hellaswag` | `mc_letter` | 缺少本地缓存 · Rowan/hellaswag / default / validation |
| `math` | `numeric_match` | 缺少本地缓存 · HuggingFaceH4/MATH-500 / default / test |
| `mmlu` | `mc_letter` | agno、langgraph、openai-agents，14042 条 |
| `mmlu-pro` | `mc_letter` | agno、langgraph，12032 条 |
| `openbookqa` | `mc_letter` | 缺少本地缓存 · allenai/openbookqa / main / test |
| `truthfulqa` | `mc_letter` | 缺少本地缓存 · truthful_qa / multiple_choice / validation |
| `gpqa` | `mc_letter` | 缺少本地缓存 · fingertap/GPQA-diamond / default / test |
| `deepsearchqa` | `deepsearch_grader` | 缺少本地缓存 · google/deepsearchqa / default / eval |
| `gdpval-aa` | `gdp_grader` | 缺少本地缓存 · openai/gdpval / default / train |
| `traject-bench` | `traject_grader` | agno，8 条 |
| `tau-bench` | `tau_grader` | 默认零售领域样本，未验证网页组合 |
| `tau2` | `tau2_grader` | 默认零售领域样本，未验证网页组合 |
| `tau3` | `tau3_grader` | 默认零售领域样本，未验证网页组合 |
| `terminal-bench-2.1` | `tb_resolved` | 需要沙盒，未开放 |

- Traject-Bench 使用仓库随包的 8 条工具样本和非官方组合评分器，未验证完整 Hugging Face 数据集。被测模型应支持函数调用。
- Claude SDK 需要 Anthropic Messages，当前网页配置仅支持 OpenAI Chat Completions。AutoGen AgentChat 需要独立环境，本机 task 环境也缺少其依赖。其余未开放框架及框架与基准的其他搭配仍待验证。
- 网页运行采用本地数据。管理员应使用服务端 task 环境准备相应分片，核对 `HF_HOME`、`HF_DATASETS_CACHE` 和读取权限。检查会读取缓存清单并核对 Arrow 记录数。模块检查使用 task 解释器，缺少依赖时在仓库根目录使用 `uv sync --project task --frozen --all-packages`，隔离项目另行准备。
- 能力查询不向模型发送请求。它只确认被测模型配置启用且凭据和绑定地址有效。实际连通性与额度由管理员在系统设置单独检查。

## 验证记录

Windows、uv、Python 3.12、Chromium、独立 SQLite 和回环模型服务。先从网页验证 MMLU、MMLU-Pro 与 Agno、LangGraph 的四个组合，再验证新增基准和新增框架。最终构建下再次从浏览器提交下表六场实验。均使用被测配置 qa v3、模拟模型 demo-alpha，每场 1 条样本，任务均为 done，重新读取 outcome 均为 complete，有效主评分各 1 条。此处验证调用、记录和判分流程，模拟回答不能用于评估模型质量。

| 基准 / 框架 | 实际样本 | 任务 ID | 实验 ID |
| --- | --- | --- | --- |
| mmlu / agno | `mmlu-all-test-03838` | `070ef3bd5ebf0781ba5d933e183167c1` | `RXhwZXJpbWVudDo4` |
| mmlu / langgraph | `mmlu-all-test-12782` | `40995b19c9a707cb0920d7712d3b632c` | `RXhwZXJpbWVudDo3` |
| mmlu-pro / agno | `mmlu-pro-5905` | `7386703075f9025db0fac44263664eb0` | `RXhwZXJpbWVudDo5` |
| mmlu-pro / langgraph | `mmlu-pro-7823` | `2fdf681a44dae7b21793eace2fa4d1ea` | `RXhwZXJpbWVudDoxMA==` |
| mmlu / openai-agents | `mmlu-all-test-10701` | `2daa8c93dbc3891ff951f4a0ae774ba1` | `RXhwZXJpbWVudDoxMQ==` |
| traject-bench / agno | `traject-v0007` | `898c35d06f9c28f2a489a35d345289a3` | `RXhwZXJpbWVudDoxMg==` |

- 两个查询接口的可运行映射一致。浏览器模拟注册表返回 503 后，23 项均显示「状态待确认」，可查看历史实验，重试后恢复。打开运行弹窗后停用唯一被测配置，旧表单提交返回 422，页面给出模型配置位置，可运行数量降为 0，恢复配置后回到 3。
- 直接提交未注册、协议不兼容、缺少依赖、未验证、缺少数据、需要沙盒的组合均返回 422。Traject-Bench 提交 9 条、MMLU 提交 14043 条也被拒绝。指定空缓存后，MMLU 和 MMLU-Pro 样本数为 0，随包工具样本仍为 8。
- 1366×768、1440×900 和 1920×1080 下检查目录、过滤器、运行弹窗和禁用详情，无横向溢出。搜索旧标识 `tau2-bench` 能定位 τ²-bench。
- 前端类型检查、生产构建、Python 静态检查和 30 项既有回归测试通过。未调用付费模型，未验证外部身份系统、真实供应商服务、Docker 或受限数据。
