# PDFPost Agent Skills (`pdfpost-skill`)

An **Agent Skills** capability pack for AI agents working with [**PDFPost**](https://pdfpost.app/). Structured in the standard [Agent Skills](https://agentskills.io) format (`SKILL.md` + `references/` + `examples/`), it teaches agents how to render PDFs, **author PDF templates**, **create and send email templates**, and navigate the full Open API / MCP contract, parameters, and limits—ready for on-demand loading in any compatible harness.

> **Why this repository exists**: The compact public skill on the website ([`https://pdfpost.app/SKILL.md`](https://pdfpost.app/SKILL.md)) is only an API quick overview, which is rarely enough for an agent to produce **validation-passing template JSON** or use email templates reliably. This repository adds full Scene JSON layouts, controlled Shopify Liquid bindings (Tier 1 + Tier 2), computed formulas, asset policies, separated email and per-slot PDF attachment variables, mail routing, complete parameter/limit tables, copy-pasteable examples, and the sharpest gotchas you cannot infer from endpoint signatures alone.

All repository documentation, skills, and comments are written in **English** (preserving exact JSON field names, error codes, and literal server default strings verbatim).

---

## Skill Catalog

| Skill | When to Load | What It Covers |
| --- | --- | --- |
| [`pdfpost`](skills/pdfpost/SKILL.md) | First contact with PDFPost, unsure which skill fits, or need MCP setup and global rules | System architecture, version/state model, MCP quickstart, three standard workflows, hard guardrails, plans & limits cheat sheet, gotchas, and glossary (`references/glossary.md`) |
| [`pdfpost-api`](skills/pdfpost-api/SKILL.md) | Calling the Open API or MCP, handling auth/scopes, errors/retries, batch jobs, or plans & limits | Complete map of 28 endpoints and 28 MCP tools, MCP client setup (DSH/Claude/Codex/Cursor/VS Code/Cline/Windsurf), API keys and 7 scopes, error/idempotency/retry matrix, master plans & limits table, and request examples |
| [`pdfpost-pdf-templates`](skills/pdfpost-pdf-templates/SKILL.md) | Creating or editing PDF templates, authoring `layout`/`variables`/`computed`, or debugging validation errors | Full Scene JSON v2 schema and elements (`text`/`image`/`shape`/`table`/`stack`, page layout, background, repeating elements), controlled Shopify Liquid bindings (Tier 1 + Tier 2, 33 filters), computed expressions and functions, image/asset policy, validation layers and numeric caps, create → draft → preview → publish workflow, and runnable template JSON examples |
| [`pdfpost-email-templates`](skills/pdfpost-email-templates/SKILL.md) | Creating or editing email templates, attaching PDFs, configuring routing, or delivering email | Email template JSON (`subject`/`bodyFormat`/`bodyContent`/`variables`/`attachments`), separated email and per-slot PDF attachment schemas, `pdfVersionId`/`filenameRule`, `{}` slot skipping, `deliver`/`deliver/batch`, routing and channels, async jobs and delivery receipts, limits/errors, and examples |

`pdfpost` is the entry skill; jump directly to a specialized skill when the task is already clear. `pdfpost-api` serves as the shared foundation for all API/MCP calls and is referenced by both template skills.

---

## Coverage (Find Answers by Task)

| What You Need to Do | Start With | Details |
| --- | --- | --- |
| Render a single PDF from an existing template | `pdfpost-api` | `references/open-api-endpoints.md`, `references/mcp-tools.md` |
| Batch render a ZIP, poll jobs, or fetch artifacts | `pdfpost-api` | `references/open-api-endpoints.md`, `references/errors-and-retries.md` |
| Create a PDF template and author layouts/elements | `pdfpost-pdf-templates` | `references/template-json.md` |
| Write controlled Shopify Liquid bindings (`{{ ... }}`, `{% if %}`, `{% for %}`, `{% assign %}`, 33 filters) | `pdfpost-pdf-templates` | `references/liquid-bindings.md` |
| Write `computed` subtotal/total formulas | `pdfpost-pdf-templates` | `references/expressions.md` |
| Upload or reference images/logos | `pdfpost-pdf-templates` | `references/assets-and-images.md` |
| Fix template save errors or check parameter limits | `pdfpost-pdf-templates` | `references/validation-and-limits.md` |
| Create an email template with body and variables | `pdfpost-email-templates` | `references/template-json.md` |
| Attach PDFs to email and pass per-slot attachment data (or skip with `{}`) | `pdfpost-email-templates` | `references/template-json.md` |
| Send single or batch emails, configure routing/channels, inspect delivery status | `pdfpost-email-templates` | `references/delivery-and-routing.md` |
| Check plan quotas, RPM, batch caps, previews, or log retention | `pdfpost-api` | `references/limits-and-plans.md` |
| Handle `401`/`403`/`409`/`422`/`429` and decide whether to retry | `pdfpost-api` | `references/errors-and-retries.md` |
| Connect DSH, Claude Code, Codex, or other MCP clients | `pdfpost-api` | `references/mcp-connection.md` |

---

## Usage

### Install with the skills CLI (skills.sh)

This repository is published as the [`pdfpost-skill` pack on skills.sh](https://skills.sh/p/C5jznndQ32r2Hg0L). Install all four skills directly:

```bash
npx skills add https://skills.sh/p/C5jznndQ32r2Hg0L
```

The CLI requires Node.js >= 22.20 and installs into the current project by default. Pass `-g` for a user-wide install, `--skill <name>` to select individual skills, and `-a <agent>` to target a specific agent (for example `-a claude-code`). New installs fetch the latest pack contents; run `npx skills update` to pull updates. See the [skills CLI reference](https://www.skills.sh/docs/cli) for all commands and flags.

### Manual installation

Each `skills/<name>/` directory is a standalone standard Agent Skill that you can install into your harness's skills directory:

- **Claude Code**: copy or symlink into `~/.claude/skills/` (or project `.claude/skills/`).
- **VS Code / Copilot**: copy into `.agents/skills/`.
- **DeepSeek Harness**: place in the profile's skills directory or install as a skill pack.
- **Other harnesses**: any client supporting Agent Skills discovery (reading `name`/`description` from `SKILL.md`) can load these directly, or point your agent at this repository.

Start by loading `pdfpost` (or go straight to the matching specialized skill). Relative links resolve from each skill directory; read `references/` on demand and copy/adapt `examples/` directly.

Production endpoints:

| Surface | URL | Notes |
| --- | --- | --- |
| **MCP (recommended for agents)** | `POST https://mcp.pdfpost.app/api/mcp` | Alias `/mcp`; Streamable HTTP, stateless JSON, no SSE, no OAuth, no stdio; `Authorization: Bearer ppk_...` (fallback `X-PDFPost-API-Key`) |
| **Open API** | [`https://api.pdfpost.app/api/v1`](https://api.pdfpost.app/api/v1) | Production base URL (origin [`https://api.pdfpost.app/`](https://api.pdfpost.app/)); `Authorization: Bearer ppk_...`; same 28 capabilities and limits as MCP |
| **Dashboard** | [`https://dash.pdfpost.app`](https://dash.pdfpost.app) | Create API keys (Settings → API Keys), publish templates, configure mail channels and billing |
| **Website & Public Skill** | [`https://pdfpost.app/`](https://pdfpost.app/) | Product site; compact docs at [`/SKILL.md`](https://pdfpost.app/SKILL.md) |

**Never** commit keys to a repository or paste them into chat. For client-specific MCP configs, env/credential references, and troubleshooting, see [`mcp-connection.md`](skills/pdfpost-api/references/mcp-connection.md).

---

## Repository Structure

```text
pdfpost-skill/
├── README.md                          # This file
├── AGENTS.md                          # Maintainer guide: sources, sync checklist, QA workflow
├── .gitignore                         # Excludes docs/ and scratch directories
├── docs/                              # Local docs & Agent Skills spec reference clone (gitignored)
├── scripts/
│   └── check-repo.mjs                 # Repo QA: frontmatter, links, JSON, cross-skill consistency, etc.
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

## Validation

```bash
node scripts/check-repo.mjs
node scripts/check-repo.mjs --json   # Machine-readable output (CI / dashboards)
```

The script resolves repository paths relative to its own location, so you can run it from any working directory (`node scripts/check-repo.mjs`; pass `--help` for the full list of checks). It scans `skills/` only and never reads `docs/`. It verifies:

- `SKILL.md` frontmatter (`name` matches directory and follows the Agent Skills spec, `description` length and triggers, `compatibility`/`metadata`, non-empty body, line count);
- All relative Markdown links (including cross-skill links; errors on links escaping the repo or pointing into `docs/`);
- All `skills/**/*.json` files (especially `examples/`) parse cleanly;
- Plan/limit consistency against the canonical plan definitions (Free/Pro/Business quotas, batch sizes, RPM, retention, template/channel/member caps), plus preview 30/h, `cc` ≤ 10, attachments ≤ 10 / 18 MiB, 50/100 pages, 2 MiB / 512 KiB, 25 versions, 100 logs, 200 WebP files, 60 token req/min, etc.;
- Confirmed cross-cutting behavior: `maxLength` 1024 and runtime 1024-byte cap, controlled Shopify Liquid (Tier 1 + Tier 2, 33 filters, `MAX_LOOP_STEPS = 500`, rejecting legacy Mustache syntax), effective ~2 MiB JSON body limit (API default vs documented 32 MiB / MCP 36 MiB), 202 shapes (`render/batch` → `statusUrl`, `deliver*` → `pollUrl`, plus `estimatedAttachments` and no `total` on single delivery), 6-counter `deliverySummary`, and `managed_domain` filtering;
- Documentation coverage of all 28 MCP tools and 28 Open API endpoints against the embedded canonical baselines, plus detection of invented tool names, unknown `/api/v1/*` paths, and wrong HTTP methods;
- Hygiene: possible leaked `ppk_` keys, bearer tokens, private/cloud keys, signed URLs, absolute host paths, and `TODO`/placeholder markers.

Exit codes: `0` = no errors (warnings allowed), `1` = errors found, `2` = checker crash.

If you want to run the official validator from the gitignored reference clone at `docs/agentskills/`:

```bash
# Example: uvx --from ./docs/agentskills/skills-ref skills-ref validate skills/pdfpost-pdf-templates
```
