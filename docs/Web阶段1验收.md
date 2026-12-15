# Web 阶段 1 · 模型与智能体配置

2026-12-15，在基线 `fc26667` 上验证本次工作区代码。W01 在本地模拟模型和注入角色条件下通过。没有调用付费模型，也未更改工作区的 `.env` 或原数据库。

## 使用入口

1. 管理员在「系统设置 → 模型配置」新建配置，选择用途、供应商、模型名和预置凭据。服务地址由凭据绑定。保存后点击「检查连接」，确认后会向该服务发送一次请求，可能计费。检查使用 OpenAI 兼容的 Chat Completions 接口，被测模型需支持文本回答，生成模型需返回 JSON 对象，裁判需支持强制函数调用。
2. 在「系统设置 → 智能体适配器」查看内置框架，修改已批准工厂的显示名称和启用状态。网页不接收代码入口。内置网页范围仍为 MMLU、MMLU-Pro 搭配 Agno 或 LangGraph。
3. 评测人员在「评测任务 → 运行测试」选择被测模型。「测试集管理 → 生成测试集」选择生成模型。运行已发布版本时，固定答案直接按规则评分，含自由回答时须选择不同于生成模型的裁判。只有支持指定模型的适配器才提供被测模型选择。
4. 在「实验管理」查看任务使用的配置，在「评估分析 → 实验配置」查看实际模型、版本、框架和预算。配置变更不回写历史实验。旧记录缺失的配置显示未知。

## 部署与权限

- 先备份数据库，再更新服务端、task 环境和前端构建。服务启动时应用 Alembic 迁移 `a2e_web_model_profiles`，新增 `web_model_profiles` 和 `adapter_settings`，并为 `benchmark_run_jobs` 增加可空的 `snapshot`。恢复时停止提交并等待在途任务结束，使用配套版本和升级前备份，单独保留升级后的数据供核对。
- 沿用平台角色。多用户部署须启用认证并配置管理员账户。关闭认证时，原有 `require_admin` 允许所有来访者管理配置，只适用于受信任的本地环境。评测操作使用有写入权限的普通成员账号，Viewer 仍为只读。
- 使用现有 `OPENAI_API_BASE` 和 `OPENAI_API_KEY` 的部署可选 `default`。多组凭据由管理员在服务环境中设置 `A2E_MODEL_CREDENTIALS`，值是完整映射。示例只包含变量名，实际密钥留在服务端。服务地址为接口前缀，不包含凭据、查询参数或片段。生产环境使用 HTTPS。

```dotenv
A2E_MODEL_CREDENTIALS='{"main":{"api_key_env":"OPENAI_API_KEY","base_url_env":"OPENAI_API_BASE"},"review":{"api_key_env":"REVIEW_API_KEY","base_url_env":"REVIEW_API_BASE"}}'
```

- `A2E_GENERATED_DATASET_ADAPTERS` 仍由部署管理员维护，每项包含 `label` 和 `entrypoint`。工厂须已安装在 task 环境中并支持无参调用。设置 `accepts_model: true` 表示工厂读取 `A2E_MODEL`、`OPENAI_API_BASE`、`OPENAI_API_KEY`，并在 `TaskTrace.raw["agent_model"]` 返回实际模型名。模型不一致的运行按失败处理。远程知识库等自管模型的适配器保留原行为，实际模型以各次运行返回值为准。

## 接口与版本

| 接口 | 行为 |
| --- | --- |
| `GET /v1/a2e/model-profiles` | 普通成员只见启用项和凭据配置状态，管理员另见预置引用和绑定地址 |
| `POST /v1/a2e/model-profiles` | 管理员新建，初始版本 1 |
| `PUT /v1/a2e/model-profiles/{id}`、`PATCH /v1/a2e/model-profiles/{id}` | 管理员提交当前版本，全量编辑或单独改变启用状态。版本冲突返回 409 |
| `POST /v1/a2e/model-profiles/{id}/check` | 限管理员，返回固定检查状态，省略上游响应正文 |
| `GET /v1/a2e/generated-adapters`、`PUT /v1/a2e/generated-adapters/{id}` | 默认只列已启用工厂。管理员可带 `include_disabled=true`，写入仅允许 `label` 和 `enabled` |
| `GET /v1/a2e/generated-run-requirements?dataset=…&version=…` | 核对数据集与版本归属，返回是否需要裁判及生成模型 |
| `POST /v1/a2e/run-experiment` | `model_profile`、`judge_profile` 使用 `{id, version}`，提交时重新检查用途、状态、版本与凭据 |
| `POST /v1/generated-datasets/draft`、`POST /v1/generated-datasets` | `generator_profile` 使用相同结构。发布时核对模型，并将配置快照写入数据集 |

网页使用显式配置。未建立某用途的托管配置时，原有 API 仍可按服务环境运行。建立后，该用途的调用须传有效选择，停用全部配置也不会改用环境默认模型。CLI 的配置文件入口保留。

## 实测记录

Windows、Python 3.12、uv、SQLite 隔离副本、Chromium、本地回环模拟服务。使用本机缓存的 MMLU 数据，从网页按顺序各提交 1 道题，真实运行 Agno、评分器和实验入库。模型服务固定回答 A，仅验证调用和记录一致性。

| 被测模型 | 实际样本 | 任务 ID | 实验 ID | 结果 |
| --- | --- | --- | --- | --- |
| demo-alpha v1 | mmlu-all-test-10917 | `9ac6692802dd73ae34399fba1f6bad85` | `RXhwZXJpbWVudDo2` | 完成，有效主评分 1 |
| demo-beta v1 | mmlu-all-test-05501 | `950728b2de6b5b6f4aee2b885909c88e` | `RXhwZXJpbWVudDo3` | 完成，有效主评分 1 |

- 两场实验的模型请求、任务快照和实验元数据一致。并发 3，最多 8 轮，每次输出上限 4096 Token，模型超时 180 秒，运行时限 1800 秒，外层每题超时 60 秒。停用 demo-alpha 后，v1 提交返回 409，旧实验仍记录 v1。
- 模拟普通成员可选用配置。新建、编辑、停用、检查连接、修改适配器、读取停用适配器和提交密钥均返回 403。未安装的工厂未列出。停用后再提交该适配器返回 422。更换为未绑定地址返回 422。
- 认证失败、地址不可达、超时、能力不匹配分别得到独立状态。模拟生成并发布了固定答案和自由回答两个测试集，页面按版本显示裁判要求。缺少必要裁判的提交返回 422。为裁判和被测模型指定不同的模拟地址与凭据后，裁判调用匹配独立凭据并返回 pass。
- 检查了浏览器请求及响应、localStorage、sessionStorage、任务详情、服务日志、运行目录、数据库转储和两场实验的 JSON、CSV 导出，均未发现模拟密钥明文。
- 备份恢复后的 SQLite 转储与备份一致，升级前 3 场实验数据保持一致，完整性检查通过。前端类型检查、生产构建和既有 24 项模型配置与执行器测试通过。1366×768、1440×900、1920×1080 下检查设置、适配器、生成页、运行弹窗和历史配置，无横向溢出。
- 待验证范围包括真实身份系统、真实付费模型、外部知识库和 PostgreSQL。未将其他基准、框架或扩展评测计入本阶段验收。
