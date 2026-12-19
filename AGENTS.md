# pdfpost-skill — PDFPost Agent Skills 仓库维护指南

> **项目定位**：面向 AI Agent 的 PDFPost 能力包（独立 Git 仓库，分支 `main`），以标准 **Agent Skills**（`skills/<name>/SKILL.md` + `references/` + `examples/`）沉淀 PDFPost 的 API/MCP、PDF 模板 JSON、邮件模板与投递、参数与限制。
> **历史基线**：官网公开的极简 skill 在 `../pdfpost-landpage/src/lib/agent-skill.ts`（`/SKILL.md`、`/llms-full.txt`）。本仓库是更完整的 agent 教材，不替代官网公开面；两边事实需保持一致。

---

## 1. 目录结构

| 路径 | 职责 |
| :--- | :--- |
| `README.md` | 仓库总览、技能目录、任务→文档映射、使用与校验说明 |
| `AGENTS.md` | 本文件：权威来源、写作约定、必保事实、同步清单 |
| `.gitignore` | 排除 `docs/agentskills/`（参考克隆）与临时目录 |
| `docs/README.md` | 说明 `docs/agentskills/` 的用途、许可证与刷新方式 |
| `docs/agentskills/` | 官方 <https://github.com/agentskills/agentskills> 本地参考克隆（**gitignored，禁止提交**） |
| `scripts/check-repo.mjs` | 仓库自检脚本（frontmatter/链接/JSON/跨技能一致性/密钥扫描） |
| `skills/pdfpost/` | **入口 skill**：系统模型、MCP 快速接入、三条标准工作流、硬性红线、限制速查、Gotchas、术语表 |
| `skills/pdfpost-api/` | Open API + MCP：连接配置、26 端点/26 Tool、鉴权/Scope、错误/重试、计划与限制、请求示例 |
| `skills/pdfpost-pdf-templates/` | PDF 模板创作：Scene JSON v2、Bind DSL、Computed 表达式、素材策略、校验/限制、示例 JSON |
| `skills/pdfpost-email-templates/` | 邮件模板创作与投递：模板 JSON、合并 Schema、附件槽位、路由/通道、deliver、限制/错误、示例 |

技能目录内的 `references/` 放按需加载的深度参考，`examples/` 放可复制 JSON。每个 skill 以 `SKILL.md` 为唯一入口，不要把 `SKILL.md` 写成长篇大全（见 §3）。

---

## 2. 权威来源（更新前必查）

| 主题 | 最高权威（按优先级） | 实现核对 |
| :--- | :--- | :--- |
| Open API 契约、26 端点、Scope、错误码、输出模式 | `../architecture/apis/open_api.md`、`../architecture/apis/api_key.md` | `../pdfpost-api/src/**`（`data_plane.rs`、`routes*`、`error.rs`） |
| PDF 模板 API、版本/草稿、预览、数据面 | `../architecture/apis/pdf_template.md` | `../pdfpost-api/src/pdf_templates/`（`schema_codec.rs`、`versions.rs`、`data_plane.rs`、`render_batch_tokens.rs`） |
| Scene JSON v2、元素、Bind DSL、Computed、素材/图片安全 | `../architecture/13-pdf-generation-schema-validation-api-and-dataflow.md`；`../pdfpost-pdf/src/**` 为最终事实 | `../pdfpost-pdf/src/{schema,scene}/**`、`bind.rs`、`expr.rs`、`assets.rs`、`service.rs`、`typst/scene.typ`、`tests/engine_and_schema_tests.rs` |
| 官方模板示例 | `../pdfpost-api/assets/library/*/template.json`（9 套真实模板） | 同上 |
| 邮件模板、合并 Schema、附件、路由、投递 | `../architecture/apis/email_template.md`、`../architecture/models/email_template.md`、`../architecture/apis/mail_channel.md`、`../architecture/models/mail_channel.md`、`../architecture/designs/mail_delivery_pipeline.md`、`mail_routing_and_security.md` | `../pdfpost-api/src/email_templates/**`、邮件相关路由/通道实现、`../pdfpost-web/src/lib/email-templates/types.ts` |
| 计划、配额、批量、保留期 | `../pdfpost-api/config/plans.toml` | `../pdfpost-api/src/config.rs`、`billing.rs` |
| MCP 工具/传输/客户端配置 | `../pdfpost-mcp/README.md`、`../pdfpost-mcp/docs/clients.md`、`../pdfpost-mcp/src/lib/mcp/**` | `../pdfpost-mcp/tests/tools.test.ts`（`EXPECTED_TOOLS`）、`scripts/e2e-http.mjs` |
| 渲染任务/批量/幂等 | `../architecture/designs/pdf_render_jobs.md`、`../architecture/models/async_jobs.md` | `../pdfpost-api/src/pdf_templates/data_plane.rs`、`../pdfpost-worker/**` |

> 文档与实现冲突时**以实现为准**，并在本仓库与对应 `architecture/` 文档中记录/修正。`architecture/01`–`16` 基线文档可能落后于 `models/`、`apis/`、`designs/`；旧品牌名 `BillQuote` 与旧路径不要写入技能。

---

## 3. 写作约定（Agent Skills 规范）

参考 `docs/agentskills/docs/specification.mdx` 与 `best-practices.mdx`：

1. **Frontmatter 合法**：`name`（≤ 64 字符，仅小写字母/数字/连字符，无连续/首尾连字符，且与目录名一致）+ `description`（≤ 1024 字符，写清「做什么 + 何时用」，包含 PDFPost、PDF template、email template 等具体触发词）。可选用 `metadata`，不要加无用字段。
2. **渐进式披露**：`SKILL.md` 保持精简（建议 150–300 行，硬上限 500 行 / 约 5k tokens）；深度细节放 `references/<topic>.md`，并在 `SKILL.md` 用「读什么、何时读」表格明确指引。引用层级保持从 `SKILL.md` 到 `references/*` 一层。
3. **正文英文**：Agent 面向内容使用英文，JSON 字段名/枚举/错误码/函数名保持实现原文（camelCase）。README/AGENTS/注释用中文。
4. **具体、可执行**：给默认做法与可复制示例，不写泛泛建议；重要规则前置（权限、破坏性操作、校验门槛）。每个 reference 开头写 "When to read this"，结尾写 "Sources"（仓库相对路径）。
5. **明确边界**：区分 Open API/MCP（**仅草稿写**）、控制台（发布/启停/删除/复制/路由/测试发送）、匿名公开面；明确「支持 / 不支持」。不要承诺不存在的端点、字段、函数、限制。
6. **示例可运行**：`examples/*.json` 必须是合法 JSON，字段名/结构与 API 实际请求一致；变量定义与绑定/公式/附件/合并 Schema 自洽；示例用明显假的 ID 与 `ppk_...` 占位符。
7. **链接可解析**：技能内用相对链接（如 `[template JSON](references/template-json.md)`）；跨技能用 `../pdfpost-api/SKILL.md` 形式。不要依赖 `docs/agentskills/`。
8. **不泄露秘密**：不写真实 Key、签名 URL、内部凭据；不引导 agent 让用户把 Key 粘贴进对话。
9. **一处事实一处维护**：限制/计划数字以 `pdfpost-api/references/limits-and-plans.md` 为汇总表；模板/邮件 skill 只写本域必需数字并与其一致，改数字时同步所有出现处（`check-repo.mjs` 会做交叉检查）。

---

## 4. 必须保持正确的关键事实（易漂移 / 易错）

这些是 agent 最容易写错、且产品变更后最容易漂移的事实。修改相关功能时逐条核对：

1. **API 载荷拆分**：PDF 模板请求体的 `layout` 仅包含 `{unit, page, fonts, pages}`；`variables`、`computed` 是同级字段；`schemaVersion` 默认 `2`，`kind` 固定 `scene`。`assemble_scene_v2_json` 会重新组装完整定义。工作空间模板**禁止** `kind: typst` 与 `type: "object"` 变量。
2. **草稿写边界**：`/api/v1/*` 与 MCP 只能创建模板/读写草稿；发布（publish）、启用/停用、删除、复制、路由元数据修改只能控制台完成。草稿永不参与渲染/投递；渲染/投递要求 `enabled = true` 且版本为 `active`/`published`。
3. **版本状态机**：`draft`（唯一可写、无版本号）→ publish 原地晋升 `active`（旧 `active` 降为不可变 `published`）；每个模板最多 1 个 draft + 1 个 active；`enabled` 必须有 active。新模板为 `unlaunched`（`enabled=false`、`activeVersionId=null`）。
4. **草稿更新是全量替换**：PDF `PUT /templates/{id}/versions/{version_id}` 必填 `layout` + `variables`，`computed` 省略或 `null` 会清空，`sampleData`/`changelog` 省略保留；邮件 `PUT /email-templates/{id}/versions/{version_id}` 必填 `subject`/`bodyFormat`/`bodyContent`/`variables`，省略 `attachments`/`sampleData`/`changelog` 分别重置为 `[]`/`{}`/`""`。
5. **列表默认只返回 enabled**：`status` 过滤支持 `all|enabled|disabled|unlaunched|has_draft`，默认 `enabled`；新建未上线模板需 `status=all` 等才能列出。`GET /templates/{id}` 在无 active 版本时回退 draft 的 Schema。
6. **计划与配额**（`plans.toml`）：Free 1,000 PDF / 0 Email / 批量 10 / RPM 20 / 模板上限 10 / 日志 7 天 / 无邮件能力 / 无发信通道；Pro 100,000 / 100,000 / 100 / 45 / 模板无上限 / 30 天 / 3 通道；Business 1,000,000 / 1,000,000 / 200 / 90 / 模板无上限 / 90 天 / 100 通道。`max_pdf_templates` 在 Pro/Business 为 `None`（无上限）。当前仅有 `free|pro|business`，旧文档中的 `Scale` 不要当既有计划承诺。
7. **限制数字**：预览 30 次/小时/工作空间；版本列表 ≤ 25；模板日志 ≤ 100 行并按方案保留期裁剪；同步渲染 ≤ 50 页、批量单条 ≤ 100 页、预览截断 30 页；PDF 草稿 `layout+variables+computed` ≤ 2 MiB、`sampleData` ≤ 512 KiB；邮件正文 ≤ 512 KiB、`sampleData` ≤ 512 KiB；名称 1..=80、描述 ≤ 500、changelog ≤ 500、邮件 subject ≤ 500；批量 body 文档上限 32 MiB、MCP 请求体上限 36 MiB，但 `pdfpost-api` 当前未覆盖 Axum 默认 2 MiB JSON body 限制（>2 MiB 在实际 API 层 413），技能必须提示有效上限 ~2 MiB；`cc` ≤ 10（单封总收件人 ≤ 11）、附件槽位 ≤ 10、动态 PDF 附件合计 ≤ 18 MiB；`filenameRule` 1..=240；批量 token WebP 1..=524,288 字节；幂等 24h；artifact 预签名 15 分钟、保留 24h；工作空间 ≤ 50 个活跃 API Key、≤ 50 条路由规则。
8. **26 个端点 = 26 个 MCP Tool**：新增/删除/改名时必须同步 `pdfpost-mcp`、`architecture/apis/open_api.md`、本仓库 `pdfpost-api` 的端点表/Tool 表/示例，以及 `open_api` 相关说明。`validate_render` / `POST /validate` 需要 `render` **或** `templates:read`；`render` 需要 `render`；投递需要 `email` + Pro/Business。
9. **输出模式**：`render_pdf` / `POST /render` 的 `output` 默认 `stream`（MCP 返回 embedded resource，无 URL）；`artifact` 返回上游 JSON（`downloadUrl` 15 分钟、artifact 24h）+ MCP `resource_link`。MCP 不存 PDF、不托管 URL、无 `/api/artifacts`；`output` 是幂等哈希的一部分。
10. **幂等与重试**：`Idempotency-Key` / `idempotencyKey` 24h 重放；同 key 必须同 payload，否则 `409 idempotency_key_payload_mismatch`；计费调用不要盲目重试或换 key；429 按 `retryAfterSecs`/`Retry-After` 退避。
11. **API Key 与鉴权**：`ppk_` + 43 base64url（47 字符）；Sent `Authorization: Bearer`（MCP 回退 `X-PDFPost-API-Key`）；7 类 Scope，`workspace:read` 强制内置；无 OAuth/Cookie/stdio；MCP Streamable HTTP 无状态 JSON、无 SSE、GET/DELETE 405、CORS 默认拒绝；来源头 `X-PDFPost-Source: mcp` + `User-Agent: PDFPost-MCP/<version>`。
12. **素材策略**：模板自有静态图片/变量默认值可用 `builtin:` / `asset:<sha256>`（静态 `data:` ≤ 4 KiB；`tmp:` 不可写入永久模板）；租户数据面（单条/批量/validate/邮件附件）**渲染期动态图片值只允许 `tmp:{batch_id}/{file_id}.webp`**，经 `POST /render/batch-token` 申请上传槽（`contentType: image/webp`、`contentLength` 1..=524,288、≤ 200 文件/次），随请求传 `batchToken`；公开面动态值只允许 `data:`/`builtin:`。**模板素材池上传/确认/删除只在控制台控制面提供**，Open API/MCP 只能引用既有 `asset:<sha256>` 或 `builtin:`；其他细节见 `pdfpost-pdf-templates/references/assets-and-images.md`。
13. **邮件**：Pro/Business + `email` Scope；`bodyFormat` 为 `html|text|markdown`；邮件自有变量类型仅 `string|number|boolean|date|enum`（无 `image`/`array`/`object`），与 PDF 变量类型（`string|number|boolean|image|color|array`）不同；附件槽 `pdfTemplateId` 必须已启用且有 active/published 版本，可选 `pdfVersionId` 钉固、`filenameRule`（≤240、禁控制字符）、`dataPath`；合并 Schema = 邮件自有变量 + 各附件变量（同名必须同类型，否则 `variable_schema_conflict`）；投递 `attachments` 省略用模板默认，传 `[]` 清空；`channelId` 与 `routingRuleId` 互斥；投递全异步 202 + `get_job`（`deliver*` 返回 `pollUrl`，`render/batch` 返回 `statusUrl`；单封投递响应还有 `estimatedAttachments`、无 `total`）；`deliverySummary` 含 `queued/sending/delivered/bounced/complained/failed`，送达/退信/投诉由 Webhook 异步回填，硬退信不退配额；投递 Worker 当前只走 BYO 通道（`byo_resend`/`byo_smtp`/`byo_ses`），`managed_domain` 通道会被过滤导致任务失败 `mail_channel_disabled`。
14. **计划门控**：Free 调邮件模板或投递端点 → `403 plan_email_not_supported`（含 `upgradeUrl`）；Free 不能创建带 `email` Scope 的 Key。

> 若上述任一条在实现中变化，先更新受影响 skill 与 `check-repo.mjs` 中的断言，再提交。

---

## 5. 同步清单（产品变更时）

| 变更 | 需要同步的文件 |
| :--- | :--- |
| `plans.toml` 计划/配额/限流/保留期 | `skills/pdfpost-api/references/limits-and-plans.md`、`skills/pdfpost/SKILL.md`（速查表）、`skills/pdfpost-pdf-templates/references/validation-and-limits.md`、`skills/pdfpost-email-templates/references/limits-and-validation.md`、`scripts/check-repo.mjs` 断言 |
| Open API 端点 / Scope / 错误码 | `architecture/apis/open_api.md`（上游）→ `skills/pdfpost-api/references/{open-api-endpoints,auth-and-scopes,errors-and-retries}.md`、`skills/pdfpost/SKILL.md`、`examples/` |
| MCP Tool / 客户端配置 | `pdfpost-mcp`（上游）→ `skills/pdfpost-api/references/{mcp-tools,mcp-connection}.md`、`skills/pdfpost/SKILL.md` |
| PDF 引擎 Schema/DSL/表达式/素材/校验 | `pdfpost-pdf` + `architecture/13` → `skills/pdfpost-pdf-templates/references/*`、`examples/*.json`、`skills/pdfpost/references/glossary.md` |
| 邮件模板字段/合并规则/附件/路由/投递 | `architecture/apis/email_template.md` 等 → `skills/pdfpost-email-templates/references/*`、`examples/*`、`glossary.md` |
| 官网公开 `SKILL.md` / `llms-full.txt` 事实 | `../pdfpost-landpage/src/lib/agent-skill.ts`（另一仓库）与本仓库保持事实一致；注意其公开面定位更精简 |

更新后运行：

```bash
node scripts/check-repo.mjs
```

---

## 6. 校验与验收

- `node scripts/check-repo.mjs` 必须全部通过：frontmatter/目录名、description 长度与触发词、相对链接、示例 JSON、26 Tool/端点表、关键限制数字跨技能一致性、明显密钥泄漏。
- 涉及模板 JSON 变更时，用真实引擎/API 行为核对（可参考 `pdfpost-pdf/tests` 与 `pdfpost-api/assets/library/*/template.json`；不要在 `pdfpost-pdf`/`pdfpost-api` 中留下临时改动）。
- 涉及 MCP 客户端配置时，对照 `../pdfpost-mcp/docs/clients.md` 当前语法与 `../pdfpost-mcp/tests`。
- 完成后检查 `git status`，不要提交 `docs/agentskills/`、临时目录或任何密钥。

---

## 7. 做与不做

**做**
- 先读权威来源与实现，再写结论；给数字标出处（reference 末尾 Sources）。
- 用具体 JSON/curl/MCP 示例表达规则；把 agent 常见错误写成 Gotchas。
- 保持 4 个 skill 的命名、术语、限制数字一致；Skill 之间用相对路径互相指引。
- 示例使用假 ID（如 `K7mN2pQ9xR4`）与 `ppk_...` 占位符。

**不做**
- 不写不存在的端点/Tool/字段/函数/限制，不把「控制台专属操作」写成 API 能力。
- 不把 `docs/agentskills/` 或 `../architecture` 内容整段搬运进本仓库后失去同步；只提炼 agent 所需。
- 不在 `SKILL.md` 中堆砌全部细节（保持 < 500 行，深度内容进 `references/`）。
- 不把真实 Key、真实 `downloadUrl`、内部凭据写进文档或示例。
- 不修改 `../architecture`、`../pdfpost-pdf`、`../pdfpost-api`、`../pdfpost-mcp`、`../pdfpost-landpage` 等其他仓库（除非任务明确要求；变更上游契约需另开任务并同步本仓库）。

---

## 8. 关联入口

- 工作区总览：[../agents.md](../agents.md)
- 架构规范：[../architecture/agents.md](../architecture/agents.md)
- PDF 引擎：[../pdfpost-pdf/agents.md](../pdfpost-pdf/agents.md)
- 核心 API：[../pdfpost-api/agents.md](../pdfpost-api/agents.md)
- 托管 MCP：[../pdfpost-mcp/agents.md](../pdfpost-mcp/agents.md)、[`docs/clients.md`](../pdfpost-mcp/docs/clients.md)
- 官网公开 skill 基线：[`../pdfpost-landpage/src/lib/agent-skill.ts`](../pdfpost-landpage/src/lib/agent-skill.ts)
- Agent Skills 规范参考：[`docs/README.md`](docs/README.md)（本地克隆 `docs/agentskills/`）
