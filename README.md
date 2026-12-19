# PDFPost Agent Skills（`pdfpost-skill`）

面向 AI Agent 的 **PDFPost** 能力包：用标准 [Agent Skills](https://agentskills.io) 格式（`SKILL.md` + `references/` + `examples/`）讲清楚如何用 PDFPost 渲染 PDF、**如何创建 PDF 模板**、**如何创建并发送邮件模板**，以及 Open API / MCP 的全部参数、约束与限制，让任意兼容 Agent Skills 的 harness 按需加载。

> **为什么有本仓库**：官网公开的极简 skill（`pdfpost-landpage/src/lib/agent-skill.ts` → `https://pdfpost.app/SKILL.md`）只覆盖了 API 速览，agent 很难据此写出**能通过校验的模板 JSON**或正确使用邮件模板。本仓库补充了 Scene JSON 版式、Bind DSL、Computed 公式、素材策略、邮件合并 Schema 与附件槽位、发信路由、完整参数/限制表与可直接复制的示例，并标出只背接口时最容易踩的坑。

技能正文使用**英文**（Agent 面向、与现有公开 `SKILL.md` 一致，JSON 字段名/错误码保持原文）；本 README 与 `AGENTS.md` 使用中文便于团队维护。

---

## 技能目录

| Skill | 何时加载 | 主要内容 |
| --- | --- | --- |
| [`pdfpost`](skills/pdfpost/SKILL.md) | 首次接触 PDFPost、不确定该用哪个技能、需要 MCP 连接与全局规则 | 系统组成、版本与状态模型、MCP 快速接入、三条标准工作流、硬性红线、计划与限制速查、Gotchas、术语表（`references/glossary.md`） |
| [`pdfpost-api`](skills/pdfpost-api/SKILL.md) | 调用 Open API / MCP、处理鉴权/Scope、错误与重试、批量任务、计划与限制 | 26 个端点与 26 个 MCP Tool 完整映射、MCP 客户端接入（DSH/Claude/Codex/Cursor/VS Code/Cline/Windsurf）、API Key 与 7 类 Scope、错误码/幂等/重试矩阵、计划与限制总表、请求示例 |
| [`pdfpost-pdf-templates`](skills/pdfpost-pdf-templates/SKILL.md) | 创建/修改 PDF 模板、写 `layout`/`variables`/`computed`、排查模板校验错误 | Scene JSON v2 全部字段与元素（text/image/shape/table/stack/页面布局/背景/重复元素）、Bind DSL、Computed 表达式与函数、图片/素材策略、校验层级与数值限制、创建→草稿→预览→发布流程、可运行示例模板 JSON |
| [`pdfpost-email-templates`](skills/pdfpost-email-templates/SKILL.md) | 创建/修改邮件模板、配置 PDF 附件、配置路由、投递邮件 | 邮件模板 JSON（subject/bodyFormat/bodyContent/variables/attachments）、合并 Schema 与冲突规则、`dataPath`/`pdfVersionId`/`filenameRule`、`deliver`/`deliver/batch`、路由与通道、异步任务与投递回执、限制/错误、示例 |

`pdfpost` 是入口 skill；任务明确时可直接加载对应专项 skill。`pdfpost-api` 是所有 API/MCP 调用的公共底座，模板类 skill 会引用它。

---

## 覆盖范围（按任务找答案）

| 你要做的事 | 先读 | 细节 |
| --- | --- | --- |
| 用已有模板渲染一张 PDF | `pdfpost-api` | `references/open-api-endpoints.md`、`references/mcp-tools.md` |
| 批量渲染 ZIP / 轮询任务 / 取产物 | `pdfpost-api` | `references/open-api-endpoints.md`、`references/errors-and-retries.md` |
| 创建 PDF 模板、写版式与元素 | `pdfpost-pdf-templates` | `references/template-json.md` |
| 写 `{{...}}` 绑定、表格行/条件（Bind DSL 无循环） | `pdfpost-pdf-templates` | `references/bind-dsl.md` |
| 写 `computed` 合计/小计公式 | `pdfpost-pdf-templates` | `references/expressions.md` |
| 图片/logo 怎么传、能用哪些引用 | `pdfpost-pdf-templates` | `references/assets-and-images.md` |
| 模板保存报错 / 参数上限 | `pdfpost-pdf-templates` | `references/validation-and-limits.md` |
| 创建邮件模板、正文与变量 | `pdfpost-email-templates` | `references/template-json.md` |
| 邮件挂 PDF 附件、`dataPath` 隔离数据 | `pdfpost-email-templates` | `references/template-json.md` |
| 发信、批量发信、路由/通道、投递回执 | `pdfpost-email-templates` | `references/delivery-and-routing.md` |
| 计划配额、RPM、批量、预览、日志保留等 | `pdfpost-api` | `references/limits-and-plans.md` |
| 401/403/409/422/429 怎么处理、能否重试 | `pdfpost-api` | `references/errors-and-retries.md` |
| 接入 DSH / Claude Code / Codex 等 MCP 客户端 | `pdfpost-api` | `references/mcp-connection.md` |

---

## 使用方式

每个 `skills/<name>/` 都是标准 Agent Skill，可整体安装到 harness 的技能目录：

- **Claude Code**：复制/软链到 `~/.claude/skills/`（或项目 `.claude/skills/`）；
- **VS Code / Copilot**：复制到 `.agents/skills/`；
- **DeepSeek Harness**：放入对应 profile 的 skills 目录或通过技能包安装；
- **其他 harness**：凡支持 Agent Skills（读取 `SKILL.md` 的 `name`/`description` 做发现）的客户端均可直接使用，或让 agent 直接指向本仓库。

建议先加载 `pdfpost`（或直接加载匹配的专项 skill）。技能内的相对链接以各 skill 目录为根；`references/` 按需读取，`examples/` 可直接复制改动。

MCP 连接（推荐给 Agent）：

```text
POST https://mcp.pdfpost.app/api/mcp        # 别名 /mcp；Streamable HTTP，无状态 JSON，无 SSE、无 OAuth、无 stdio
Authorization: Bearer ppk_...               # 回退头 X-PDFPost-API-Key
```

API Key 在控制台 `https://dash.pdfpost.app`（Settings → API Keys）创建，**不要**提交到仓库或粘贴进对话。各客户端配置、环境变量/凭据引用方式与排障见 [`mcp-connection.md`](skills/pdfpost-api/references/mcp-connection.md)。

---

## 仓库结构

```text
pdfpost-skill/
├── README.md                          # 本文件
├── AGENTS.md                          # 维护者指南：权威来源、更新清单、校验流程
├── .gitignore                         # 排除 docs/agentskills/ 与临时目录
├── docs/
│   ├── README.md                      # 说明 docs/agentskills 参考仓库（不纳入版本控制）
│   └── agentskills/                   # 官方 agentskills 指南/规范本地克隆（gitignored）
├── scripts/
│   └── check-repo.mjs                 # 仓库自检：frontmatter、链接、示例 JSON、跨技能限制一致性等
└── skills/
    ├── pdfpost/
    │   ├── SKILL.md
    │   └── references/glossary.md
    ├── pdfpost-api/
    │   ├── SKILL.md
    │   ├── references/
    │   └── examples/
    ├── pdfpost-pdf-templates/
    │   ├── SKILL.md
    │   ├── references/
    │   └── examples/
    └── pdfpost-email-templates/
        ├── SKILL.md
        ├── references/
        └── examples/
```

---

## 校验

```bash
node scripts/check-repo.mjs
node scripts/check-repo.mjs --json   # 机器可读结果（CI/看板）
```

脚本按自身位置解析仓库路径，可在任意目录运行（`node scripts/check-repo.mjs`；`--help` 查看全部检查项），除 `skills/` 外不扫描 `docs/`。检查内容：

- `SKILL.md` frontmatter（`name` 与目录同名且符合 Agent Skills 规范、`description` 长度/触发词、`compatibility`/`metadata`、正文非空、行数）；
- 全部相对 Markdown 链接（含跨技能链接；越出仓库或指向 `docs/` 均报错）；
- `skills/**/*.json`（尤其 `examples/`）可解析；
- 计划/限制与 `../pdfpost-api/config/plans.toml` 一致（Free/Pro/Business 配额、批量、RPM、保留期、模板/通道/成员上限），及预览 30/h、cc≤10、附件≤10/18 MiB、50/100 页、2 MiB/512 KiB、25 版本、100 日志、200 WebP、60 token/min 等；
- 跨技能已确认行为：`maxLength` 1024 与运行时 1024 字节上限（拒绝旧 20,000）、有效 ~2 MiB JSON body limit（Axum 默认 vs 文档 32 MiB / MCP 36 MiB）、`render/batch`=`statusUrl` 与 `deliver*`=`pollUrl`（+`estimatedAttachments`/`total`）的 202 形状、6 计数器 `deliverySummary`、`managed_domain` 过滤说明；
- 26 个 MCP Tool 与 26 个 Open API 端点均被文档化（对照 `../pdfpost-mcp/tests/tools.test.ts` 与 `../architecture/apis/open_api.md` §2），并检测虚构的 tool 名/未知 `/api/v1/*` 路径/错误 HTTP 方法；
- 卫生检查：疑似真实 `ppk_` Key、Bearer Token、私钥/云密钥、签名 URL、绝对宿主路径、TODO/占位符。

退出码：`0` 表示无 error（warning 不阻断），`1` 表示有 error，`2` 表示脚本自身异常。源码仓库（`../pdfpost-api`、`../pdfpost-mcp`、`../architecture`）缺失时会退回脚本内置的权威基线值并给出 warning。

Agent Skills 官方规范参考克隆位于 `docs/agentskills/`（已 gitignore），如需额外用官方校验器：

```bash
# 例：uvx --from ./docs/agentskills/skills-ref skills-ref validate skills/pdfpost-pdf-templates
```

---

## 事实来源与维护

- **最高权威**：工作区 `architecture/apis/`、`architecture/models/`、`architecture/designs/`（优先于 `01`–`16` 基线文档）；实现细节以 `pdfpost-pdf/src/`、`pdfpost-api/src/`、`pdfpost-api/config/plans.toml`、`pdfpost-mcp/` 为准。若文档与实现冲突，**以实现为准**并回写文档。
- 产品变更（计划/配额、端点/Tool、模板 Schema/DSL/表达式、邮件合并规则、MCP 客户端配置）时，按 [AGENTS.md](AGENTS.md) 的「同步清单」更新对应 skill，并运行 `node scripts/check-repo.mjs`。
- `docs/agentskills/` 仅作编写参考，不随仓库分发；其许可证见克隆目录（代码 Apache-2.0 / 文档 CC-BY-4.0）。

---

## 关联仓库

- 工作区总览：[../agents.md](../agents.md)
- 架构与契约：[../architecture/agents.md](../architecture/agents.md)（`apis/open_api.md`、`apis/pdf_template.md`、`apis/email_template.md`、`models/`、`designs/`）
- PDF 引擎：[../pdfpost-pdf/agents.md](../pdfpost-pdf/agents.md)
- 核心 API：[../pdfpost-api/agents.md](../pdfpost-api/agents.md)（`config/plans.toml`、`assets/library/*/template.json`）
- 托管 MCP：[../pdfpost-mcp/agents.md](../pdfpost-mcp/agents.md)、[`docs/clients.md`](../pdfpost-mcp/docs/clients.md)
- 官网公开 skill 基线：[`pdfpost-landpage/src/lib/agent-skill.ts`](../pdfpost-landpage/src/lib/agent-skill.ts)（`/SKILL.md`、`/llms-full.txt`）
