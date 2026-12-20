# pdfpost-skill — Maintainer Guide for the PDFPost Agent Skills Repository

> **Scope**: A standalone Git repository (branch `main`) packaging **PDFPost** capabilities for AI agents using the standard **Agent Skills** format (`skills/<name>/SKILL.md` + `references/` + `examples/`). It covers the Open API/MCP surface, PDF template JSON, email templates and delivery, parameters, and limits.
> **Baseline**: The compact public skill served by the marketing site lives at `../pdfpost-landpage/src/lib/agent-skill.ts` (`/SKILL.md`, `/llms-full.txt`). This repository is the comprehensive agent handbook rather than a replacement for the public skill; facts must stay consistent across both.

---

## 1. Repository Layout

| Path | Responsibility |
| :--- | :--- |
| `README.md` | Repository overview, skill catalog, task-to-doc map, usage, and validation |
| `AGENTS.md` | This guide: authoritative sources, writing conventions, invariant facts, and sync checklist |
| `.gitignore` | Excludes `docs/agentskills/` (local reference clone) and scratch directories |
| `docs/README.md` | Explains the purpose, license, and refresh workflow for `docs/agentskills/` |
| `docs/agentskills/` | Local reference clone of <https://github.com/agentskills/agentskills> (**gitignored — never commit**) |
| `scripts/check-repo.mjs` | Automated QA script (frontmatter, links, JSON, cross-skill consistency, secret scan) |
| `skills/pdfpost/` | **Entry skill**: system model, MCP quickstart, three standard workflows, hard guardrails, limits quick reference, gotchas, and glossary |
| `skills/pdfpost-api/` | Open API + MCP: connection setup, 26 endpoints / 26 tools, auth/scopes, errors/retries, plans and limits, and request examples |
| `skills/pdfpost-pdf-templates/` | PDF template authoring: Scene JSON v2, Bind DSL, computed expressions, asset policy, validation/limits, and example JSON |
| `skills/pdfpost-email-templates/` | Email template authoring and delivery: template JSON, merged schema, attachment slots, routing/channels, `deliver`, limits/errors, and examples |

Place deep, on-demand reference material in each skill's `references/` directory and copy-pasteable JSON in `examples/`. Each skill has a single entry point (`SKILL.md`); keep it concise rather than turning it into an exhaustive manual (see §3).

---

## 2. Authoritative Sources (Check Before Updating)

| Topic | Highest Authority (in priority order) | Implementation Check |
| :--- | :--- | :--- |
| Open API contract, 26 endpoints, scopes, error codes, output modes | `../architecture/apis/open_api.md`, `../architecture/apis/api_key.md` | `../pdfpost-api/src/**` (`data_plane.rs`, `routes*`, `error.rs`) |
| PDF template API, versions/drafts, preview, data plane | `../architecture/apis/pdf_template.md` | `../pdfpost-api/src/pdf_templates/` (`schema_codec.rs`, `versions.rs`, `data_plane.rs`, `render_batch_tokens.rs`) |
| Scene JSON v2, elements, Bind DSL, computed expressions, asset/image security | `../architecture/13-pdf-generation-schema-validation-api-and-dataflow.md`; `../pdfpost-pdf/src/**` is the final source of truth | `../pdfpost-pdf/src/{schema,scene}/**`, `bind.rs`, `expr.rs`, `assets.rs`, `service.rs`, `typst/scene.typ`, `tests/engine_and_schema_tests.rs` |
| Official library templates | `../pdfpost-api/assets/library/*/template.json` (9 real templates) | Same as above |
| Email templates, merged schema, attachments, routing, delivery | `../architecture/apis/email_template.md`, `../architecture/models/email_template.md`, `../architecture/apis/mail_channel.md`, `../architecture/models/mail_channel.md`, `../architecture/designs/mail_delivery_pipeline.md`, `mail_routing_and_security.md` | `../pdfpost-api/src/email_templates/**`, mail routes/channel implementation, `../pdfpost-web/src/lib/email-templates/types.ts` |
| Plans, quotas, batch sizes, retention | `../pdfpost-api/config/plans.toml` | `../pdfpost-api/src/config.rs`, `billing.rs` |
| MCP tools, transport, client configs | `../pdfpost-mcp/README.md`, `../pdfpost-mcp/docs/clients.md`, `../pdfpost-mcp/src/lib/mcp/**` | `../pdfpost-mcp/tests/tools.test.ts` (`EXPECTED_TOOLS`), `scripts/e2e-http.mjs` |
| Render jobs, batches, idempotency | `../architecture/designs/pdf_render_jobs.md`, `../architecture/models/async_jobs.md` | `../pdfpost-api/src/pdf_templates/data_plane.rs`, `../pdfpost-worker/**` |

> When documentation and implementation disagree, **implementation wins**. Record and fix the drift in both this repository and the corresponding `architecture/` document. Baseline docs `architecture/01`–`16` may lag behind `models/`, `apis/`, and `designs/`; never introduce the legacy brand name `BillQuote` or legacy paths into skills.

---

## 3. Writing Conventions (Agent Skills Specification)

Reference `docs/agentskills/docs/specification.mdx` and `best-practices.mdx`:

1. **Valid frontmatter**: Include `name` (≤ 64 characters, lowercase letters/digits/single hyphens only, no leading/trailing/consecutive hyphens, matching the directory name) and `description` (≤ 1024 characters, explaining both what the skill does and when to use it, with concrete triggers such as `PDFPost`, `PDF template`, and `email template`). `metadata` is optional; omit unused fields.
2. **Progressive disclosure**: Keep `SKILL.md` lean (target 150–300 lines; hard cap 500 lines / ~5k tokens). Move deep detail into `references/<topic>.md` and point to each file from `SKILL.md` with a clear "what to read and when" table. Keep reference depth one hop from `SKILL.md` to `references/*`.
3. **English throughout**: Write all skill content, repository docs (`README.md`, `AGENTS.md`, `docs/README.md`), and comments in idiomatic English. Preserve exact JSON field names, enums, error codes, function names, and literal server default strings verbatim.
4. **Concrete and actionable**: Lead with defaults and copy-pasteable examples rather than vague advice; put critical rules (permissions, destructive operations, validation gates) up front. Start every reference file with "When to read this" and end it with "Sources" (repo-relative paths).
5. **Explicit boundaries**: Clearly separate Open API/MCP (**draft-only writes**), the console (publish, enable/disable, delete, duplicate, routing edits, test sends), and the anonymous public plane. State what is and is not supported. Never promise nonexistent endpoints, fields, functions, or limits.
6. **Runnable examples**: Every `examples/*.json` file must be valid JSON whose field names and shape match real API requests. Keep variable declarations, bindings, formulas, attachments, and merged schemas internally consistent. Use obviously fake IDs and `ppk_...` placeholders.
7. **Resolvable links**: Use relative links within a skill (for example, `[template JSON](references/template-json.md)`) and `../pdfpost-api/SKILL.md`-style paths across skills. Never link into `docs/agentskills/`.
8. **No leaked secrets**: Never include real API keys, signed URLs, or internal credentials. Never instruct an agent to ask users to paste an API key into chat.
9. **Single source of truth**: Maintain the master plan/limits table in `pdfpost-api/references/limits-and-plans.md`. Template and email skills should list only domain-relevant numbers and keep them identical; update every occurrence together (`check-repo.mjs` cross-checks them).

---

## 4. Invariant Facts (Drift-Prone & Error-Prone)

These are the facts agents most often get wrong and that drift most easily when the product changes. Verify each one when updating related features:

1. **API payload split**: On PDF template requests, `layout` contains only `{unit, page, fonts, pages}`; `variables` and `computed` are sibling fields; `schemaVersion` defaults to `2` and `kind` is fixed to `scene`. `assemble_scene_v2_json` reassembles the full definition. Workspace templates **forbid** `kind: typst` and `type: "object"` variables.
2. **Draft-only write boundary**: `/api/v1/*` and MCP can only create templates and read/write drafts. Publishing, enabling/disabling, deleting, duplicating, and editing routing metadata are console-only. Drafts are never rendered or delivered; rendering and delivery require `enabled = true` and an `active`/`published` version.
3. **Version state machine**: `draft` (the only writable state, unnumbered) → publish promotes it in place to `active` (demoting the previous `active` to immutable `published`). Each template has at most 1 draft and 1 active version; `enabled` requires an active version. Newly created templates start as `unlaunched` (`enabled=false`, `activeVersionId=null`).
4. **Draft updates are full replacements**: PDF `PUT /templates/{id}/versions/{version_id}` requires `layout` + `variables`; omitting `computed` or passing `null` clears it, while omitting `sampleData`/`changelog` preserves them. Email `PUT /email-templates/{id}/versions/{version_id}` requires `subject`/`bodyFormat`/`bodyContent`/`variables`; omitting `attachments`/`sampleData`/`changelog` resets them to `[]`/`{}`/`""`.
5. **List endpoints default to `enabled` only**: The `status` filter accepts `all|enabled|disabled|unlaunched|has_draft` and defaults to `enabled`. Newly created unlaunched templates require `status=all` (or another matching filter) to appear. `GET /templates/{id}` falls back to the draft schema when no active version exists.
6. **Plans and quotas** (`plans.toml`): Free — 1,000 PDF / 0 email / batch 10 / 20 RPM / 10 PDF templates / 7-day logs / no email capability / 0 mail channels; Pro — 100,000 / 100,000 / 100 / 45 RPM / unlimited templates / 30-day logs / 3 channels; Business — 1,000,000 / 1,000,000 / 200 / 90 RPM / unlimited templates / 90-day logs / 100 channels. `max_pdf_templates` is `None` (unlimited) on Pro and Business. Only `free|pro|business` exist today; do not promise `Scale` from legacy docs as an existing plan.
7. **Limits**: Preview 30/hour/workspace; version list ≤ 25; template logs ≤ 100 rows (pruned by plan retention); sync render ≤ 50 pages, batch item ≤ 100 pages, preview truncated at 30 pages; PDF draft `layout+variables+computed` ≤ 2 MiB and `sampleData` ≤ 512 KiB; email body ≤ 512 KiB and `sampleData` ≤ 512 KiB; name `1..=80`, description ≤ 500, changelog ≤ 500, email subject ≤ 500; batch body is documented at 32 MiB and MCP allows up to 36 MiB, but `pdfpost-api` does not override Axum's default 2 MiB JSON body limit (> 2 MiB returns `413` at the API layer), so skills must call out the effective ~2 MiB limit; `cc` ≤ 10 (≤ 11 total recipients per message), attachment slots ≤ 10, dynamic PDF attachments ≤ 18 MiB combined; `filenameRule` `1..=240`; batch-token WebP `1..=524,288` bytes; idempotency 24h; artifact presigned URL 15 min with 24h retention; workspace ≤ 50 active API keys and ≤ 50 routing rules.
8. **26 endpoints = 26 MCP tools**: Whenever endpoints are added, removed, or renamed, sync `pdfpost-mcp`, `architecture/apis/open_api.md`, and this repository's `pdfpost-api` endpoint table, tool table, examples, and overview notes. `validate_render` / `POST /validate` requires `render` **or** `templates:read`; `render` requires `render`; delivery requires `email` + Pro/Business.
9. **Output modes**: `render_pdf` / `POST /render` defaults `output` to `stream` (MCP returns an embedded resource with no URL); `artifact` returns upstream JSON (`downloadUrl` valid 15 min, artifact retained 24h) plus an MCP `resource_link`. MCP does not store PDFs, host URLs, or expose `/api/artifacts`. `output` is part of the idempotency hash.
10. **Idempotency and retries**: `Idempotency-Key` / `idempotencyKey` replays for 24h. Reusing a key with a different payload returns `409 idempotency_key_payload_mismatch`. Do not blindly retry billable calls or rotate keys; on `429`, back off using `retryAfterSecs`/`Retry-After`.
11. **API keys and auth**: `ppk_` + 43 base64url characters (47 total). Send `Authorization: Bearer` (MCP also falls back to `X-PDFPost-API-Key`). There are 7 scopes, with `workspace:read` always enforced. No OAuth, cookies, or stdio. MCP uses stateless JSON Streamable HTTP (no SSE; `GET`/`DELETE` return `405`; CORS denied by default) with `X-PDFPost-Source: mcp` and `User-Agent: PDFPost-MCP/<version>`.
12. **Asset policy**: Template-owned static images and variable defaults may use `builtin:` or `asset:<sha256>` (static `data:` ≤ 4 KiB; `tmp:` cannot be stored in permanent templates). On the tenant data plane (single/batch render, validate, email attachments), **dynamic render-time image values only allow `tmp:{batch_id}/{file_id}.webp`**, uploaded via `POST /render/batch-token` (`contentType: image/webp`, `contentLength` `1..=524,288`, ≤ 200 files per request) with `batchToken` passed on the render request. Public-plane dynamic values only allow `data:`/`builtin:`. **Uploading, confirming, and deleting template asset-pool items are console-only control-plane operations**; Open API/MCP can only reference existing `asset:<sha256>` or `builtin:` assets. See `pdfpost-pdf-templates/references/assets-and-images.md` for details.
13. **Email**: Requires Pro/Business + `email` scope. `bodyFormat` is `html|text|markdown`. Email-owned variable types are only `string|number|boolean|date|enum` (no `image`/`array`/`object`), which differs from PDF variable types (`string|number|boolean|image|color|array`). Each attachment slot's `pdfTemplateId` must be enabled with an active/published version, with optional `pdfVersionId` pinning, `filenameRule` (≤ 240 chars, no control characters), and `dataPath`. The merged schema combines email-owned variables and all attachment variables (name collisions must share the same type or fail with `variable_schema_conflict`). On deliver, omitting `attachments` uses template defaults while passing `[]` clears them. `channelId` and `routingRuleId` are mutually exclusive. All deliveries are async `202` + `get_job` (`deliver*` returns `pollUrl`, whereas `render/batch` returns `statusUrl`; single-delivery responses include `estimatedAttachments` and no `total`). `deliverySummary` tracks `queued/sending/delivered/bounced/complained/failed`; delivered/bounced/complained are backfilled asynchronously by webhooks, and hard bounces do not refund quota. The delivery worker currently sends only through BYO channels (`byo_resend`/`byo_smtp`/`byo_ses`); `managed_domain` channels are filtered out and fail jobs with `mail_channel_disabled`.
14. **Plan gating**: Calling email template or delivery endpoints on Free returns `403 plan_email_not_supported` (including `upgradeUrl`). Free workspaces cannot create API keys with the `email` scope.

> If any of these facts change in the implementation, update the affected skills and the assertions in `check-repo.mjs` before committing.

---

## 5. Sync Checklist (When the Product Changes)

| Change | Files to Sync |
| :--- | :--- |
| `plans.toml` plans, quotas, rate limits, retention | `skills/pdfpost-api/references/limits-and-plans.md`, `skills/pdfpost/SKILL.md` (quick reference), `skills/pdfpost-pdf-templates/references/validation-and-limits.md`, `skills/pdfpost-email-templates/references/limits-and-validation.md`, assertions in `scripts/check-repo.mjs` |
| Open API endpoints, scopes, error codes | `architecture/apis/open_api.md` (upstream) → `skills/pdfpost-api/references/{open-api-endpoints,auth-and-scopes,errors-and-retries}.md`, `skills/pdfpost/SKILL.md`, `examples/` |
| MCP tools or client configs | `pdfpost-mcp` (upstream) → `skills/pdfpost-api/references/{mcp-tools,mcp-connection}.md`, `skills/pdfpost/SKILL.md` |
| PDF engine schema, DSL, expressions, assets, validation | `pdfpost-pdf` + `architecture/13` → `skills/pdfpost-pdf-templates/references/*`, `examples/*.json`, `skills/pdfpost/references/glossary.md` |
| Email template fields, merge rules, attachments, routing, delivery | `architecture/apis/email_template.md`, etc. → `skills/pdfpost-email-templates/references/*`, `examples/*`, `glossary.md` |
| Public website `SKILL.md` / `llms-full.txt` facts | `../pdfpost-landpage/src/lib/agent-skill.ts` (separate repo) kept consistent with this repo; note its leaner public-facing scope |

After updating, run:

```bash
node scripts/check-repo.mjs
```

---

## 6. Validation & Acceptance

- `node scripts/check-repo.mjs` must pass cleanly: frontmatter/directory names, description length and triggers, relative links, example JSON, 26-tool / 26-endpoint tables, cross-skill limit consistency, and secret scanning.
- When changing template JSON, verify against actual engine/API behavior (see `pdfpost-pdf/tests` and `pdfpost-api/assets/library/*/template.json`; do not leave temporary edits in `pdfpost-pdf` or `pdfpost-api`).
- When changing MCP client configs, verify syntax against `../pdfpost-mcp/docs/clients.md` and `../pdfpost-mcp/tests`.
- Check `git status` before finishing; never commit `docs/agentskills/`, scratch directories, or secrets.

---

## 7. Do's and Don'ts

**Do**
- Read the authoritative source and implementation before stating conclusions; cite sources at the end of each reference file.
- Express rules with concrete JSON, `curl`, or MCP examples; capture common agent mistakes as Gotchas.
- Keep naming, terminology, and limit numbers consistent across all four skills; cross-link skills with relative paths.
- Use fake IDs (such as `K7mN2pQ9xR4`) and `ppk_...` placeholders in examples.

**Don't**
- Do not invent nonexistent endpoints, tools, fields, functions, or limits, and do not present console-only actions as API capabilities.
- Do not copy whole chunks of `docs/agentskills/` or `../architecture` into this repo where they will drift out of sync; distill only what agents need.
- Do not cram exhaustive detail into `SKILL.md` (keep it under 500 lines; put deep material in `references/`).
- Do not put real keys, real `downloadUrl` values, or internal credentials in docs or examples.
- Do not modify sibling repos (`../architecture`, `../pdfpost-pdf`, `../pdfpost-api`, `../pdfpost-mcp`, `../pdfpost-landpage`) unless explicitly asked; upstream contract changes belong in a separate task synced back here.

---

## 8. Related Entry Points

- Workspace overview: [../agents.md](../agents.md)
- Architecture specs: [../architecture/agents.md](../architecture/agents.md)
- PDF engine: [../pdfpost-pdf/agents.md](../pdfpost-pdf/agents.md)
- Core API: [../pdfpost-api/agents.md](../pdfpost-api/agents.md)
- Hosted MCP: [../pdfpost-mcp/agents.md](../pdfpost-mcp/agents.md), [`docs/clients.md`](../pdfpost-mcp/docs/clients.md)
- Public website skill baseline: [`../pdfpost-landpage/src/lib/agent-skill.ts`](../pdfpost-landpage/src/lib/agent-skill.ts)
- Agent Skills spec reference: [`docs/README.md`](docs/README.md) (local clone at `docs/agentskills/`)
