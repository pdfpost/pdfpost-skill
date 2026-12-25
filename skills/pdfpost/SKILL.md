---
name: pdfpost
description: Use when a task involves PDFPost — rendering PDFs from managed templates and JSON data, creating or editing PDF templates (scene JSON layout, variables, computed formulas), creating email templates or sending email with dynamically rendered PDF attachments, or connecting to PDFPost's hosted MCP server or Open API. Entry-point skill that routes to pdfpost-api, pdfpost-pdf-templates, and pdfpost-email-templates.
---

# PDFPost

PDFPost renders vector PDFs from versioned, workspace-managed templates plus JSON data, and (on Pro/Business) delivers email with dynamically rendered PDF attachments through the workspace's own mail channels. Agents use it through one hosted **MCP server** or the same **Open API**; humans manage and publish templates in the console at `https://dash.pdfpost.app`.

This skill is the entry point. Load the focused skill for the job:

| Task | Load |
| --- | --- |
| Render an existing template, batch render/deliver, poll jobs, workspace/quota, API keys & scopes, errors, retries, plans & limits | `pdfpost-api` → [SKILL.md](../pdfpost-api/SKILL.md) |
| Create or edit a **PDF template**: scene JSON layout, elements, variables, bindings, computed formulas, images, validation, preview | `pdfpost-pdf-templates` → [SKILL.md](../pdfpost-pdf-templates/SKILL.md) |
| Create or edit an **email template**: subject/body/variables, PDF attachments, routing, delivery | `pdfpost-email-templates` → [SKILL.md](../pdfpost-email-templates/SKILL.md) |

## How PDFPost is organized

- **Workspace** — templates, jobs, and quota are scoped to a workspace. `get_workspace` / `GET /api/v1/workspace` reports plan, quota, entitlements, and the API key's scopes. Call it first when you need to know what is allowed.
- **PDF templates** — an identity (`name`, `category`, `description`) plus **versions** in states `draft`, `active`, `published`. The template-level `enabled` switch gates API rendering. A new template is `unlaunched` (no active version). A version is `draft` (the only writable state); publishing promotes it to `active` and demotes the old `active` to immutable `published`. Only `enabled` templates with an active/published version render.
- **Email templates** (Pro/Business) — `subject`, `bodyFormat` (`html` / `text` / `markdown`), `bodyContent`, `variables`, and up to 10 dynamic PDF attachment slots, bound to a mail channel or routing rule. Same draft/active/published lifecycle and `enabled` gate as PDF templates.
- **Draft-only API** — MCP and `/api/v1/*` can create templates, read/write **drafts**, and upload/confirm persistent workspace image assets (`asset:<sha256>`). Publishing, enabling/disabling, deleting, duplicating, deleting assets, and routing metadata changes are **console-only**; a human must do them. API keys, workspaces, mail channels, and routing rules are also created/managed in the console. Drafts never render or deliver.
- **Renders & deliveries** — `render_pdf` is synchronous (`output: "stream"` by default, or `"artifact"`). Batch renders and all email deliveries are asynchronous: `202` + `jobId`, then poll `get_job` until the job reaches `succeeded`, `partial_failed`, or `failed`.

See [glossary](references/glossary.md) for precise definitions of statuses, scopes, asset schemes, output modes, and job fields.

## Connect (MCP, recommended for agents)

Endpoint: `POST https://mcp.pdfpost.app/api/mcp` (alias `/mcp`). Transport: Streamable HTTP, stateless JSON responses; no SSE, no OAuth, no stdio. Auth header: `Authorization: Bearer ppk_...` (`X-PDFPost-API-Key` is accepted as a fallback). API keys are created in the console at Settings → API Keys; format is `ppk_` + 43 base64url characters, and every key includes `workspace:read` plus at least one business scope.

DeepSeek Harness — add to the profile's `cordis.patch.yml` (requires `expandTemplates: true` for `${credential:...}`):

```yaml
- insert:
    - id: mcp-pdfpost
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        serverName: pdfpost
        transport: streamable-http
        url: https://mcp.pdfpost.app/api/mcp
        headers:
          Authorization: 'Bearer ${credential:PDFPOST_API_KEY}'
        expandTemplates: true
        failOnStartupError: true
```

Claude Code:

```bash
claude mcp add --transport http pdfpost "https://mcp.pdfpost.app/api/mcp" \
  --header "Authorization: Bearer $PDFPOST_API_KEY"
```

Codex CLI (`~/.codex/config.toml`): `[mcp_servers.pdfpost]` with `url = "https://mcp.pdfpost.app/api/mcp"` and `bearer_token_env_var = "PDFPOST_API_KEY"`.
Cursor / Windsurf: `{"mcpServers":{"pdfpost":{"url":"https://mcp.pdfpost.app/api/mcp","headers":{"Authorization":"Bearer ${env:PDFPOST_API_KEY}"}}}}`.
VS Code: top-level `servers` with `"type": "http"` plus `inputs` for the key. Cline: `"type": "streamableHttp"`.
All verified snippets, DSH credential-resolution notes, and troubleshooting: [mcp-connection.md](../pdfpost-api/references/mcp-connection.md).

Tools appear as `mcp__pdfpost__<tool>` in most harnesses. Prefer MCP for agent work; use the Open API (`https://api.pdfpost.app/api/v1`) when you need raw HTTP or must keep the key off the hosted MCP layer. Both expose the same 31 capabilities with the same scopes and limits.

## Standard workflows

### 1. Render a PDF from an existing template
1. `get_workspace` — confirm plan, quota, and the key's scopes.
2. `list_pdf_templates` (default `status=enabled`) → `get_pdf_template` → read `inputSchema` (closed schema, `additionalProperties: false`).
3. `validate_render` — free dry run; fix `data` until valid.
4. `render_pdf` — default `output: "stream"` returns the PDF as an MCP embedded resource; pass `output: "artifact"` for a short-lived R2 `downloadUrl` (15 min; artifact expires after 24 h) plus a `resource_link`. Pass `idempotencyKey` when a billable call may be retried.
5. Batch: `render_pdf_batch` → `202` + `jobId` (response carries `statusUrl`) → `get_job` with backoff → ZIP `downloadUrl`.

### 2. Create a PDF template
1. Read `pdfpost-pdf-templates` before authoring JSON.
2. `create_pdf_template` with `name` + `layout` (`{unit, page, fonts, pages}`), `variables`, optional `computed`, `sampleData` — or pass `sourceLibraryId` instead of `layout` to clone an official library template (the two are mutually exclusive). This creates an `unlaunched` template plus its initial draft.
3. Iterate with `update_pdf_template_draft` (full replacement — send the complete state) → `preview_pdf_template_version` (SVG; 0 PDF quota; 30 runs/hour/workspace; uses `sampleData` or pass `data`).
4. A human publishes the draft and enables the template in the console. Only then can it be rendered.

### 3. Create and send an email template (Pro/Business)
1. Read `pdfpost-email-templates`.
2. `create_email_template` with `name`, `subject`, `bodyFormat`, `bodyContent`, `variables`, optional `attachments`, and optional routing binding (`mailBindingType` + `mailChannelId` or `mailRoutingRuleId`). Attached PDF templates must already be enabled with an active/published version.
3. Iterate with `update_email_template_draft` (full replacement — send the complete state).
4. A human publishes/enables it in the console; publishing requires a routing binding.
5. `deliver_email` (one `to`, `cc` ≤ 50, email-only `data`, slot-ordered `attachments: [{pdfTemplateId, data?}]` with `{}` to skip a slot) or `deliver_email_batch` (per-recipient `data` and `attachments` inside `recipients[]`, no top-level `attachments`) → `202` + `jobId` (responses carry `pollUrl`) → `get_job`.

## Hard rules

- **Never ask the user to paste an API key into the conversation.** Use env/credential references in harness config. Never write keys, auth headers, or presigned `downloadUrl`s to logs, files, or chat.
- **Draft-only writes**: do not promise publishing, enabling, disabling, deleting, duplicating, or routing edits through MCP/Open API — those are console-only.
- **Drafts never render or deliver.** Rendering/delivery needs an `enabled` template and an active/published version.
- **Validate before spending quota.** `validate_render` is free; template preview is free. Quota is charged only on successful renders/deliveries.
- **Draft updates replace, not merge.** Read the current version first, then send the complete intended state. For PDF drafts, omitted/null `computed` clears it; `sampleData` and `changelog` omitted are preserved. For email drafts, omitted `attachments`, `sampleData`, and `changelog` reset to `[]`, `{}`, and `""`. See the focused skills.
- **Retries**: pass `idempotencyKey` (`Idempotency-Key` header) and reuse the exact same key and payload within 24 h. Never silently retry a billed call with a new key. On `429`, wait `retryAfterSecs` / `Retry-After`.
- **Email** requires Pro or Business and the `email` scope (`403 plan_email_not_supported` on Free). Delivery currently works only through BYO channels (`byo_resend`, `byo_smtp`, `byo_ses`); the delivery worker filters out `managed_domain` channels.
- **Scope discipline**: request only the scopes a task needs. A missing scope returns `403 insufficient_scope` with `requiredScope`.
- **Template edits must respect the validation rules** in each focused skill; invalid schemas fail at save time (`422 template_schema_invalid`) and charge nothing.

## Limits at a glance

| Plan | Max batch | Workspace RPM | Email delivery | PDF templates |
| --- | ---: | ---: | --- | --- |
| Free | 10 | 20 | No | 10 |
| Pro | 100 | 45 | Yes | no cap |
| Business | 200 | 90 | Yes | no cap |

Cross-cutting limits (full tables in [limits-and-plans.md](../pdfpost-api/references/limits-and-plans.md)):

- Template preview: 30 runs/hour/workspace. Version lists: ≤ 25 entries. Template logs: ≤ 100 rows (clipped to `retentionDays`).
- PDF render: ≤ 50 pages per synchronous render, ≤ 100 pages per batch item. Preview truncates at 30 pages.
- Request body: the documented batch payload cap is 32 MiB and the MCP request-body cap is 36 MiB, **but the API server currently enforces a default 2 MiB JSON body limit**, so raw JSON bodies above ~2 MiB are rejected with `413` before the handler. Keep JSON request bodies under 2 MiB (split batches, trim `sampleData`, keep template drafts compact).
- Draft sizes: PDF `layout` + `variables` + `computed` ≤ 2 MiB; `sampleData` ≤ 512 KiB; email `bodyContent` ≤ 512 KiB; email `sampleData` ≤ 512 KiB. Names 1..=80 chars; descriptions ≤ 500; changelog ≤ 500; email subject ≤ 500.
- Email: `cc` ≤ 50 (≤ 51 recipients per message; email quota = `1 + unique cc`, PDFs billed once per active slot), ≤ 10 attachment slots, rendered dynamic PDF attachments ≤ 18 MiB per message.
- Idempotency replay window: 24 h. Artifacts: presigned URL 15 min, stored 24 h.
- Workspace limits: ≤ 50 active API keys, ≤ 50 mail routing rules, ≤ 10 workspaces per user (≤ 1 owned Free workspace).
- Available plans: `free`, `pro`, and `business`. Free cannot create `email`-scoped API keys.

## Gotchas agents get wrong

- **`layout` is not the full scene file.** In API/MCP payloads, `layout` holds `{unit, page, fonts, pages}`; `variables` and `computed` are sibling fields, and `schemaVersion` defaults to `2`. Do not nest `variables`/`computed` inside `layout`, and never set `kind: "typst"` (workspace templates are Scene JSON only).
- **Lists hide unlaunched templates by default.** `list_pdf_templates` / `list_email_templates` default to `status=enabled`; pass `status=all` or `unlaunched` to see a template you just created. `get_pdf_template` still returns the draft schema when no active version exists.
- **One draft per template.** Creating another draft returns `409 draft_already_exists`; update the existing draft or ask a human to publish/delete it in the console.
- **`update_*_draft` is a full replacement with asymmetric omit semantics** — see Hard rules. Don't send partial patches.
- **`output: "stream"` vs `"artifact"`.** Some harnesses do not surface MCP embedded resources; use `output: "artifact"` there (or read the embedded resource when supported). The mode is part of the idempotency request hash, so switching modes with the same key returns `409 idempotency_key_payload_mismatch`.
- **Separated email & PDF attachment payloads.** On `/api/v1/deliver`, top-level `data` holds **email-owned variables only** (used for `subject`, `bodyContent`, and attachment `filenameRule`), and `attachments` is a slot-ordered array `[{pdfTemplateId, data?}]` matching the template version's slots exactly (no runtime slot override; pass `data: {}` to skip validating, rendering, attaching, and billing that slot). On `/api/v1/deliver/batch`, there is no top-level `attachments` field — each `recipients[]` entry carries its own `data` and `attachments`.
- **`validate_render` scope** is `render` **or** `templates:read`; the template preview endpoint needs `templates:read`. Rendering requires `render`; delivery requires `email`.
- **`preview` is SVG only** (`format: "svg"` or omitted); requesting `pdf` preview returns `400 invalid_template_params`.
- **202 response shapes differ by endpoint**: `render_pdf_batch` returns `statusUrl` (plus `total`, `templateId`, `versionId`, `inputFormat`, `outputFormat`); `deliver_email` returns `pollUrl` + `estimatedAttachments` (no `total`/`statusUrl`); `deliver_email_batch` returns `pollUrl` + `total`. Always take `jobId` and call `get_job`.
- **JSON parser errors are plain text**: missing required JSON fields, wrong types, bad JSON, wrong `Content-Type`, or an oversized body produce plain-text `400`/`413`/`415`/`422` responses without the structured `error`/`hint` JSON envelope. Check the HTTP status and message text in that case.
- **Persistent workspace image assets can be uploaded through the Open API and MCP (`templates:write`, 30 requests/min/workspace).** Call `create_pdf_template_asset_upload_token` (`POST /api/v1/templates/assets/upload-token`), `PUT` raw bytes to `uploadUrl` with exact `requiredHeaders` (120 s TTL), then call `confirm_pdf_template_asset_upload` (`POST /api/v1/templates/assets/confirm`) to obtain `asset:<sha256>` (static `image/webp` or sanitized `image/svg+xml`, unified ≤ 5 MiB; the web console converts PNG/JPEG/GIF to static WebP locally; `previewUrl` is omitted on `/api/v1`). Deleting assets (`DELETE /api/templates/assets/{sha256}`) and the binary preview proxy remain console-only. Dynamic per-render images go through `render/batch-token` (static `image/webp` or `image/svg+xml`, ≤ 5 MiB) → `tmp:{batchId}/{fileId}.{webp|svg}` reference plus `batchToken`.
- **Email variables are not PDF variables.** Email-owned variables allow only `string | number | boolean | date | enum`; PDF templates allow `string | number | boolean | image | color | array`. Do not declare `image` or `array` email variables.

## Errors

Tool failures return `isError: true` with structured JSON: `error`, `message`, `httpStatus`, and optional `requestId`, `requiredScope`, `retryAfterSecs`, `rateLimit`, `hint`. Read the `hint`, fix the payload or scope, and honor `retryAfterSecs` before retrying. Full matrix and self-correction flows: [errors-and-retries.md](../pdfpost-api/references/errors-and-retries.md).

## Where to go next

- [pdfpost-api](../pdfpost-api/SKILL.md) — MCP connection, all 31 endpoints/tools, auth & scopes, errors & retries, limits & plans, request examples.
- [pdfpost-pdf-templates](../pdfpost-pdf-templates/SKILL.md) — scene JSON v2, controlled Shopify Liquid bindings, computed expressions, assets/images, validation & limits, example templates.
- [pdfpost-email-templates](../pdfpost-email-templates/SKILL.md) — email template JSON, separated email and per-slot PDF schemas, attachments, routing/delivery, limits, example payloads.
- [glossary](references/glossary.md) — precise terminology and lifecycle states.
- Console: `https://dash.pdfpost.app` (create API keys under Settings → API Keys). Public docs: `https://pdfpost.app/SKILL.md`, `https://pdfpost.app/llms-full.txt`.
