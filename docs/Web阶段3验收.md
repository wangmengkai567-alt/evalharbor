# Web 阶段 3 验收记录 · 创建实验与高级参数

2026-12-15，基线 `0d54432` 加本阶段工作区变更。W03 在隔离 SQLite、Chromium、本地缓存与回环模拟模型环境通过。实际调用了智能体 SDK、任务执行器和主评分器。模拟回答仅用于核对流程。

## 从网页创建实验

在「评测任务」选择可运行基准、框架和被测配置，填写基本设置，按需展开高级设置。点击「预览实验」核对值和来源，再点击「确认运行」。提交后打开任务详情，可展开运行参数。任务完成后可在评估页核对实际版本、采样任务 ID、预算和评分器。在已结束任务内点击「新建实验」可开始一场独立实验。

| 参数 | 取值与作用 |
| --- | --- |
| 项目名 | 1–200 个字符，留空由服务端生成，供执行器关联项目 |
| 样本数 | 1 至可用样本数，随机无放回。全量模式使用全部样本，禁用种子 |
| 随机种子 | 0 至 9223372036854775807，网页传十进制文本。未指定时按服务端生成的提交标识确定，预览及本次重试保持一致 |
| 并发数、单任务超时 | 正整数，分别按样本数和秒设置。内置已开放组合的执行器默认值为 3 和 60 秒 |
| 总截止时间 | 正数，单位秒，约束每条样本的智能体运行，和单任务超时取先到者。整批网页任务另有 6 小时限制 |
| 最大轮次、输出 Token 上限 | 正整数，前者按框架约束轮次或工具调用，后者作用于单次模型请求 |
| 模型调用超时 | 正数，单位秒，允许小数。OpenAI Agents 将该值传入客户端，LangGraph 与 OpenAI Agents 也执行智能体总截止时间 |
| 专用选项 | τ 系列支持 retail / airline。Terminal-Bench 2.1 的任务 ID 与排除类别互斥。页面按能力显示，阶段 2 未开放的组合继续受限 |
| 自建测试集 | 选择已发布版本和获准适配器，按该版本全量运行。只在适配器接受模型时选择被测配置，仅含固定答案时无需裁判。执行器固定并发 1、智能体 120 秒、评分 60 秒 |

预览和执行共用 task 的 `resolve_run_settings`。最大轮次、Token、请求超时及截止时间依次采用显式参数、环境设置、基准默认值。环境键分别为 `A2E_MAX_TURNS` / `A2E_MAX_STEPS`、`A2E_MAX_TOKENS`、`A2E_LLM_TIMEOUT`、`A2E_RUN_DEADLINE` / `A2E_AGNO_DEADLINE`。并发数与单任务超时沿用 CLI 的默认规则。

## 接口与追溯

- `POST /v1/a2e/run-preview` 与 `POST /v1/a2e/run-experiment` 使用同一套请求模型和准备流程。预览不创建任务、不调用模型。内置参数包括 `dataset`、`agent`、`model_profile`、`project_name`、`n`、`sample_seed`、`domain`、`task_ids`、`exclude_categories`、`concurrency`、`timeout`、`run_deadline`、`max_turns`、`max_tokens`、`llm_timeout`。错误响应通过 `X-Run-Field` 标识已知字段，未知字段不回显输入。
- 预览返回 `snapshot`、`idempotency_key`、`preview_id`。确认时发送相同请求体，把两个标识分别填入 `Idempotency-Key` 和 `X-Run-Preview`。服务器重新检查可运行性、配置及版本。预览过期或同键异参返回 409。同键同参重发只返回原任务。旧 API 可直接提交。
- 任务快照保存提交配置和执行器报告的实际版本。内置实验各自创建隔离数据集，复现实验时要固定源数据和顺序。实验元数据保存实际样本 ID、模型、框架、预算来源及主评分器。自建版本在提交、执行器加载、创建实验及结果关联时核验归属。

## 验收证据

使用本地同一份 `cais/mmlu / all / test` 缓存（14042 条），被测模型 `demo-alpha`。网页使用 QA v1，CLI 使用相同回环地址与模型。CLI 命令在隔离服务环境下执行，设置 `PYTHONUTF8=1`、`HF_HUB_OFFLINE=1`、`A2E_MAX_TOKENS=531`、`A2E_MAX_TURNS=8`。

```powershell
uv run --project task --frozen --no-sync python task/examples/run_experiment.py --dataset=mmlu --agent=agno --n=5 --sample-seed=9223372036854775807 --project-name=web-phase-three --model=demo-alpha --max-turns=4 --concurrency=2 --timeout=90 --llm-timeout=18.5 --result-file="$qa/cli.json"
```

| 场景 | 任务 ID | 实验 ID | 核对结果 |
| --- | --- | --- | --- |
| CLI 基线 | 无 Web 任务 | `RXhwZXJpbWVudDox` | 实际隔离版本 #4，完成 5 条 |
| Web 双击确认 | `0043ab9a3b77448aafd69e45a86e5d53` | `RXhwZXJpbWVudDoy` | 实际隔离版本 #5，1 个任务、5 条有效主评分 |
| 自建旧版本 | `78d5467e56f24719b80747ba8f19f5c7` | `RXhwZXJpbWVudDoz` | 已存在 #3，选择 #2 后全量运行 1 条，结果页显示实际运行版本 #2 |
| LangGraph 响应丢失 | `fdea84ecb22f4d018a61ab8376509dce` | `RXhwZXJpbWVudDo0` | 服务器受理后截断浏览器响应，再次提交复用原键，自动种子 748067594234273230 与落库一致 |
| OpenAI Agents | `987c8bc8dc3d43f0827b7d38f2c85d36` | `RXhwZXJpbWVudDo1` | 种子 0，最大 3 轮、205 Token、请求 20.25 秒、总截止 45 秒，完成并保存 1 条有效主评分 |
| 从已完成任务新建 | `e78de2789e384e58aeb0e2ce3efa7b0c` | `RXhwZXJpbWVudDo2` | 新标识，双击确认只提交一次，完成后结果页显示版本 #8 |

- CLI 与 Web 的 Agno 实验各 5 条，两场合计 10 次模型调用。按顺序读取实验元数据，任务 ID 均为 `mmlu-all-test-05187`、`mmlu-all-test-10756`、`mmlu-all-test-10342`、`mmlu-all-test-02173`、`mmlu-all-test-13165`。两场的模型、框架、项目、种子、评分器 `mc_letter` 及版本 `local-letter-exact-v1` 均一致。并发 2、单任务 90 秒、轮次 4、模型请求 18.5 秒来自显式设置，531 Token 来自环境，截止 1800 秒来自基准。
- 自建样本由隔离库准备，使用仓库已有的本地模拟适配器。跨数据集版本返回 404。样本越界、无效种子、全量带种子、无效预算、不适用领域、冲突筛选、未经允许的参数及自建附加预算均被拒绝。浏览器将超范围种子的焦点定位到种子输入框。同键异参和过期预览均返回 409。
- MMLU 全量模式预览为 14042 / 14042，未实际执行该全量任务。未验证付费模型、外部适配器、Docker 或尚未开放的组合。实验 ID 仅对应本轮隔离库。
- 1366、1440、1920 像素宽度下预览无横向溢出。既有回归覆盖 task runners、模型配置、执行器、隔离进程及 MMLU 评分器，32 项通过。前端类型检查、生产构建和变更 Python 文件的静态检查通过。

## 发布与回滚

同步部署 server、task 和 UI，重新构建网页并重启服务。无数据库表结构变更。回滚时先停止提交并等待在途任务结束，保留已有结果，再将三部分恢复至同一基线版本，重新构建并重启。
