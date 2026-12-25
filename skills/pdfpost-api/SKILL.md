---
name: pdfpost-api
description: Call the PDFPost Open API (/api/v1) and hosted MCP server (31 endpoints / 31 tools). Use when connecting a harness to PDFPost MCP, authenticating with ppk_ API keys and scopes, discovering templates and reading inputSchema, inspecting email template PDF attachments, uploading persistent template image assets (asset:<sha256>), validating or rendering PDFs (stream or artifact), batch rendering, delivering email with rendered PDF attachments, polling jobs, authoring drafts, or handling idempotency, rate limits, quotas, plan limits, errors, and retries. Includes MCP configs for DeepSeek Harness, Claude Code, Codex CLI, Cursor, VS Code, Cline, Windsurf/Devin, plus copy-ready HTTP and JSON-RPC examples.
---

# PDFPost API & MCP

This is the operational skill for PDFPost's **Open API** (`https://api.pdfpost.app/api/v1`, 31 endpoints) and **hosted MCP server** (`https://mcp.pdfpost.app/api/mcp`, the same 31 capabilities as tools). Both are authenticated with one `ppk_...` API key and enforce the same scopes, plan gates, quotas, and limits.

- Authoring a **PDF template's scene JSON** (`layout`, elements, variables, computed, controlled Liquid bindings, assets)? Read [pdfpost-pdf-templates](../pdfpost-pdf-templates/SKILL.md).
- Authoring **email content, email variables, PDF attachment slots, or routing**? Read [pdfpost-email-templates](../pdfpost-email-templates/SKILL.md).
- New to PDFPost and unsure which skill to load? Start at [pdfpost](../pdfpost/SKILL.md).

## When to use this skill

- Connecting an agent harness (DSH, Claude Code, Codex CLI, Cursor, VS Code, Cline, Windsurf/Devin) to PDFPost MCP, or calling `/api/v1/*` directly.
- Finding templates, reading a template's closed `inputSchema`, validating data, rendering a PDF, running a batch, sending email, and polling async jobs.
- Debugging `401`/`403`/`404`/`409`/`422`/`429`/`503`, missing scopes, plan gates, idempotency conflicts, or rate limits.
- Creating or updating **draft** PDF/email templates through the API/MCP and handing off to a human for publishing.
- Checking plans, quotas, batch limits, payload limits, and retention.

Do **not** use this skill to invent template layouts or email bodies: use the two authoring skills, then come back here to call the API.

## Surfaces: pick the right one

| Surface | Use for | Auth | Notes |
| --- | --- | --- | --- |
| **Hosted MCP** `POST https://mcp.pdfpost.app/api/mcp` (alias `/mcp`) | Agent harnesses and tool-calling agents (recommended) | `Authorization: Bearer ppk_...` (fallback `X-PDFPost-API-Key`) | Streamable HTTP, stateless JSON, no SSE, no OAuth, no stdio. 31 tools, usually named `mcp__pdfpost__<tool>`. |
| **Open API** `https://api.pdfpost.app/api/v1` | Raw HTTP, scripts, non-MCP automation, or when the key must not pass through the hosted MCP layer | `Authorization: Bearer ppk_...` | Same 31 capabilities and limits. No CORS/browser-session layer; do not call it from browser JS with cookies. |
| **Console** `https://dash.pdfpost.app` | Creating/revoking API keys, publishing/enabling/disabling/deleting/duplicating templates, routing binding, mail channels/rules, workspace asset deletion/preview proxy, test sends, billing | Console session (cookie + CSRF + RBAC) | **Console-only actions are not available on `/api/v1/*` or MCP.** Never use console cookies for API/MCP calls. |
| **Public anonymous** `/api/public/*` | Website template library previews and trial render (5 endpoints; 60 rpm/IP, render 20 rpm/IP) | None | Not for workspace data. Not covered by this skill. |

Not offered anywhere in the API/MCP: OAuth, stdio/local npm client, `savePath`, `includePdfBase64`, `/api/artifacts`, CSV batch, or workspace asset deletion/binary preview proxy.

## Quick connect (MCP)

Endpoint: `POST https://mcp.pdfpost.app/api/mcp` (alias `/mcp`). Every request needs `Authorization: Bearer ppk_...` (47 chars) and `Accept: application/json, text/event-stream`. The server adds `X-PDFPost-Source: mcp` and `User-Agent: PDFPost-MCP/<version>` upstream, so usage is attributed to `agent`; you do not set source headers yourself for MCP.

| Client | Where | Minimal config |
| --- | --- | --- |
| DeepSeek Harness | profile `cordis.patch.yml` (or `dsh web --patch <file>`) | see YAML below; requires `expandTemplates: true` for `${credential:PDFPOST_API_KEY}` |
| Claude Code | `claude mcp add --transport http pdfpost ... --header "Authorization: Bearer $PDFPOST_API_KEY"` or project `.mcp.json` | remote entry `"type": "http"` + `headers` (supports `${VAR}`) |
| Codex CLI | `~/.codex/config.toml` or trusted project `.codex/config.toml` | `[mcp_servers.pdfpost]` with `url` and `bearer_token_env_var = "PDFPOST_API_KEY"` |
| Cursor | `.cursor/mcp.json` or `~/.cursor/mcp.json` | `mcpServers.pdfpost` with `url` + `headers.Authorization: Bearer ${env:PDFPOST_API_KEY}` |
| VS Code | `.vscode/mcp.json` (top-level `servers` + `inputs`) | `"type": "http"`, `url`, `${input:pdfpost-api-key}`; new Copilot portable config uses `.mcp.json` `mcpServers` + `${VAR}` |
| Cline | MCP Servers → Configure, or `cline_mcp_settings.json` | `mcpServers.pdfpost` with `"type": "streamableHttp"` (required; otherwise it falls back to SSE and fails) |
| Windsurf / Devin | `.devin/mcp_config.json` or `~/.config/devin/mcp_config.json` (legacy `~/.codeium/windsurf/mcp_config.json`) | `mcpServers.pdfpost` with `url` (not `serverUrl`) + `${env:PDFPOST_API_KEY}` |

DeepSeek Harness (full block):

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

- **Never ask the user to paste an API key into the conversation.** Put it in an env var or credential reference (DSH `${credential:...}`, Claude `${VAR}`, Cursor/Windsurf `${env:...}`, Codex `bearer_token_env_var`/`env_http_headers`, VS Code `inputs`). Keep non-interpolating configs (`Cline` headers, Codex `http_headers`) local and private.
- Do **not** configure OAuth, `oauth`, `command`, `args`, or stdio. `GET`/`DELETE` on the endpoint return `405`; there is no SSE or session.
- Browser-origin calls are denied by default (`403 forbidden_origin`); CLI/harness clients send no `Origin`. Operators can allowlist origins with `PDFPOST_MCP_CORS_ORIGINS`.
- Full copy-ready configs, DSH credential resolution, raw JSON-RPC, result reading, and troubleshooting: [mcp-connection.md](references/mcp-connection.md).

## API keys & scopes

- Key format: `ppk_` + 43 base64url characters (256-bit), **47 characters total**; only the creation response returns `plainKey` once; stored/masked as `ppk_xxxx....xxxx` (16 chars). Created/revoked only in the console (**Settings → API Keys**); the control plane is `/api/settings/api-keys` (console session, Owner/Admin for writes) and is **not** part of `/api/v1/*`.
- Send `Authorization: Bearer ppk_...`. On the MCP endpoint only, `X-PDFPost-API-Key: ppk_...` is a fallback when `Authorization` is absent (if `Authorization` is present and invalid, it is rejected; there is no fallback). The Open API accepts only `Authorization`.
- There is **no OAuth**, no browser login, and no API-key creation via the Open API/MCP. Keys can expire (`expiresIn`: `never | 30d | 90d | 365d`); a workspace may have at most **50** active keys (`409 api_key_limit_exceeded`).
- **7 scopes**, in canonical order: `workspace:read` (always injected, baseline), `workspace:overview`, `render`, `email`, `templates:read`, `templates:write`, `logs:read`. Create keys with at least one business scope; `workspace:read` alone is rejected (`400 invalid_api_key_params`). The baseline does not replace per-endpoint scope checks.

| Scope | Grants (endpoints / tools) |
| --- | --- |
| `workspace:read` (always) | `GET /workspace`, `get_workspace` |
| `workspace:overview` | `GET /overview`, `get_overview` |
| `render` | `POST /render`, `/render/batch`, `/render/batch-token`, `POST /validate` (also accepts `templates:read`), `GET /jobs/{id}` for `batch_render` |
| `email` | `POST /deliver`, `/deliver/batch`, `GET /jobs/{id}` for `single_deliver`/`batch_deliver`, `GET /email-templates/{id}/attachments*` (active/published email versions only) |
| `templates:read` | PDF/email template lists, details, version lists/contents, email attachment reads, SVG preview, and `POST /validate` |
| `templates:write` | Create PDF/email templates, create/update draft versions (drafts only), email attachment reads, upload/confirm persistent R2 template assets (`asset:<sha256>`) |
| `logs:read` | `GET /templates/{id}/logs`, `GET /email-templates/{id}/logs` |

- **Plan gating**: email template endpoints (`GET/POST /email-templates*`, versions, logs) and `POST /deliver*` require Pro or Business (`allowEmailDelivery = true`); Free returns `403 plan_email_not_supported` with `upgradeUrl` and cannot create an `email`-scoped key. A key that already has `email` survives a downgrade but email endpoints stay blocked. Template reads, PDF render/validate, previews, workspace, and overview are not plan-gated (quota and template count apply).
- Full auth pipeline order, creation/revocation details, scope-per-endpoint map, attribution headers, and security rules: [auth-and-scopes.md](references/auth-and-scopes.md).

## Standard workflows

### 1. Handshake and discovery (do this first)

1. `get_workspace` / `GET /workspace` — confirm `planCode`, `allowEmailDelivery`, `entitlements`, remaining quota, and **which scopes the key has** (`apiKey.scopes`). `quota` may be `null` before a quota period exists.
2. `list_pdf_templates` / `GET /templates` — defaults to `status=enabled`. Pass `status=all` (or `unlaunched`, `disabled`, `has_draft`) to see drafts/unlaunched templates. Filter with `q`, `category`; paginate with `cursor` + `limit` (default 50, max 100). Email: `list_email_templates` (default 20, max 100).
3. `get_pdf_template` / `GET /templates/{id}` — read the full closed `inputSchema` (`additionalProperties: false`), `variables`, `computedSummary`, `metrics30d`, and `status`. Unlaunched templates fall back to the draft schema. Email: `get_email_template` returns the email-only `inputSchema`, per-slot PDF attachment schemas (`attachments[].{inputSchema, variables, sampleData}`), and routing summary.

### 2. Render a PDF (synchronous)

1. Pick an **enabled** template with a published active version (`status="enabled"`). Drafts, disabled, and unlaunched templates never render (`400 template_disabled`; explicit draft `versionId` → `400 template_version_not_published`).
2. `validate_render` / `POST /validate` with `templateId`, `data` (object, or non-empty array for batch validation), optional `versionId`, `batchToken`, `strict` — free, no audit, no quota. Fix `fields[]` from `422 schema_validation_failed` until `valid: true`.
3. `render_pdf` / `POST /render` with one `data` object. Choose delivery:
   - `output: "stream"` (default) → `200 application/pdf`; MCP returns an embedded PDF resource (`application/pdf`, base64) plus metadata, no URL.
   - `output: "artifact"` → `200 application/json` with `downloadUrl` (R2 presigned, **15 min**) and `artifactExpiresAt` (**24 h**); MCP returns the upstream JSON as `structuredContent` plus a `resource_link`.
   - Pass `idempotencyKey` / `Idempotency-Key` on any call you may retry. `render_pdf` consumes 1 PDF quota on success; replay charges 0.
4. Save/download the result immediately. Do not log or share presigned URLs.

### 3. Batch render (asynchronous ZIP)

1. `render_pdf_batch` / `POST /render/batch` with `data` = non-empty array of objects (`1..=max_batch_size`: Free 10 / Pro 100 / Business 200), optional `filename` (ZIP name), `filenameRule` (per-PDF name, ≤240 chars, e.g. `CI-{{invoiceNo}}.pdf`), `versionId`, `batchToken`, `idempotencyKey`.
2. Response is fixed `202` with `jobId` (plus `total`, `statusUrl`, `templateId`, `versionId`, `inputFormat`, `outputFormat`). Poll `get_job` / `GET /jobs/{jobId}` with backoff until `succeeded`, `partial_failed`, or `failed`.
3. When ready, `get_job` returns a fresh 15-minute ZIP `downloadUrl`, `artifactExpiresAt` (24 h), `billed {pdf, email}`, and up to 100 `errors[]`. Expired artifacts return `downloadUrl: null`, `artifactExpired: true` (not an error). Batch rendering requires R2; without it, expect `503 asset_storage_not_configured`.
4. **Request-size reality check:** the documented batch body limit is 32 MiB and the MCP request body limit is 36 MiB, but the Open API server currently enforces a default **2 MiB** JSON body limit. A request body above ~2 MiB is rejected with HTTP `413` (MCP surfaces `http_413`). Keep `data`/`recipients` payloads small and split into multiple batches; do not rely on the 32 MiB figure until the API limit is raised.

### 4. Deliver email (asynchronous, Pro+)

1. Confirm Pro/Business, `email` scope, and a published + enabled email template (`get_email_template` → check `enabled`, `activeVersionId`, email `inputSchema`, and per-slot `attachments[]` PDF schemas).
2. `deliver_email` / `POST /deliver` for one `to` plus optional `cc` (≤50), `replyTo`, email-only `data` (for `subject`, `bodyContent`, and attachment `filenameRule`), slot-ordered `attachments: [{pdfTemplateId, data?}]`, and optional `channelId` **or** `routingRuleId` (mutually exclusive; omit both to use the template binding).
   - `attachments` must match the template version's defined slots in exact count and `pdfTemplateId` order (no runtime slot override; omit or pass `[]` only when the template defines 0 attachment slots). Pass `data: {}` on any slot to skip validating, rendering, attaching, and billing that PDF. Every non-skipped attachment PDF must be enabled with an active/published version (`400 attachment_pdf_not_published`).
3. `deliver_email_batch` / `POST /deliver/batch` accepts `recipients[]` (`1..=max_batch_size`, each `{to, cc?, replyTo?, data?, attachments?: [{pdfTemplateId, data?}]}`) with **no top-level `attachments` field**; any invalid recipient/schema rejects the whole batch (`422 schema_validation_failed`, 0 quota).
4. Both return `202` + `jobId`; poll `get_job` until terminal. Delivery quota is reserved at submission (`1 + unique cc` email credits + active non-skipped PDF slots per recipient), charged on successful send; failed renders/synchronous SMTP failures release it; a later hard bounce does not refund. `get_job` exposes `deliverySummary {queued, sending, delivered, bounced, complained, failed}` and, for a succeeded single delivery, `messageId`/`channelId`/`routingMatchedBy`.
5. Routing, channels, bounces, and content authoring: [pdfpost-email-templates](../pdfpost-email-templates/SKILL.md).

### 5. Draft authoring loop (API/MCP write path)

1. **Create the template + initial draft**:
   - PDF: `create_pdf_template` / `POST /templates` with `name` (1..80) + either `layout` (+ `variables`, `computed`, `sampleData`, `schemaVersion`) or `sourceLibraryId` (+ optional `locale`) to clone the official library; **never both** (`400 invalid_template_params`). Omit both for a blank A4 v2 draft. Result is `status:"unlaunched"`, `enabled:false`, `draftVersionId`.
   - Email: `create_email_template` / `POST /email-templates` with `name`, optional `subject`/`bodyFormat`/`bodyContent`/`variables`/`attachments`/`sampleData`, and optional routing binding (`mailBindingType` `rule`|`channel` + matching id).
2. **Read before writing**: `get_pdf_template_version` / `get_email_template_version` (or `get_*_template` for the schema). `list_*_versions` returns at most the latest 25 versions.
3. **Iterate**: `update_pdf_template_draft` / `update_email_template_draft` (full replacement — see table below) or `create_*_version` (direct content, or clone from `sourceVersionId`). A template can have **at most one draft**; a second create returns `409 draft_already_exists`. Only `draft` versions are writable (`409 template_version_not_draft`).
4. **Preview PDF drafts**: `preview_pdf_template_version` / `POST /templates/{id}/versions/{version_id}/preview` (`format: "svg"` or omitted; `data` optional, falls back to `sampleData` then generated sample; inline `override` forbidden; `pdf` format rejected). Pure SVG, **0 PDF quota**, counts toward **30 previews/hour/workspace**, writes an audit log. This is not a PDF render.
5. **Hand off**: a human must publish and enable the template in the console. The API/MCP cannot publish, enable, disable, delete, duplicate, or change metadata/routing. Then render/deliver.

**Draft update is full replacement — omitted fields have asymmetric semantics:**

| Draft update | Required | Omitted / `null` |
| --- | --- | --- |
| `update_pdf_template_draft` (`PUT /templates/{id}/versions/{version_id}`) | `layout`, `variables` | `computed` omitted or `null` **clears** computed formulas; `schemaVersion` defaults to `2`; `sampleData` and `changelog` omitted are **preserved** |
| `update_email_template_draft` (`PUT /email-templates/{id}/versions/{version_id}`) | `subject`, `bodyFormat`, `bodyContent`, `variables` | `attachments` → `[]`, `sampleData` → `{}`, `changelog` → `""` (**cleared**) |

Always fetch the current version first and send the complete intended state. `create_pdf_template_version` direct mode (`layout` present) still resolves/validates the active version (or given `sourceVersionId`) as lineage; `create_email_template_version` direct mode requires at least one of `subject`/`bodyFormat`/`bodyContent`/`variables`/`attachments` (only `sampleData` is treated as clone mode).

### 6. Logs and usage

- `get_pdf_template_logs` / `GET /templates/{id}/logs` (`logs:read`; filters `status`, `channel`, `source`, `limit` default 20, max 100) and `get_email_template_logs` (`status`, `source`, `limit`; Pro+). Rows are clipped to the workspace's plan retention (`retentionDays`); email recipients are masked (`a***@example.com`, or `***`).
- `get_overview` / `GET /overview` (`workspace:overview`) returns KPI/trend/source breakdown (`api`/`agent`/`console`) and PDF/email template counts; Free returns `null` email fields. `range` is `24h | 3d | 7d` (default) `| 30d`; `tz` is an IANA zone (default `UTC`).

### 7. Job polling rules

- Terminal statuses: `succeeded`, `partial_failed`, `failed`. Non-terminal: `queued`, `processing`, `assembling`.
- Poll with backoff (e.g., 1–2 s, then 5–10 s; cap by your tool timeout). Do not tight-loop. `total`, `completed`, `failed`, `progressPct` are returned; `errors[]` holds at most 100 items (`totalErrors` is the true count).
- Fetch the artifact URL on each poll when needed: batch ZIPs are stored 24 h and every poll mints a fresh 15-minute presigned URL; after expiry the job still returns `downloadUrl: null` and `artifactExpired: true`.
- Delivery job reads are scope-checked by `jobType` (`batch_render` → `render`; `single_deliver`/`batch_deliver` → `email`), not by a separate "jobs" scope.

## Draft-only boundary (hard limits)

| Capability | MCP / Open API | Console (human) |
| --- | --- | --- |
| Read templates, versions, schemas, previews, logs | Yes | Yes |
| Create template + initial draft (`unlaunched`) | Yes | Yes |
| Create a draft version / update a draft version | Yes (drafts only) | Yes |
| Publish a draft, enable/disable, delete, duplicate | **No** (`404`/`405`; no tools) | Yes |
| Change template metadata (`PATCH`), routing binding after create, channels/rules | **No** | Yes |
| Create/revoke API keys, workspaces, members, delete/preview-proxy workspace assets | **No** | Yes |
| Upload/confirm persistent template assets (`asset:<sha256>`) | Yes (`templates:write`, 30 req/min/ws) | Yes |
| Test-send email / preview test delivery | **No** | Yes |
| Validate data, render, batch, deliver, poll jobs | Yes | Yes |

- `POST /templates` and `POST /email-templates` always create `status:"unlaunched"`, `enabled:false`, `activeVersionId:null` — never published/enabled.
- There is no `DELETE`/`PATCH`/`enable`/`disable`/`duplicate` for templates or versions, no `publish`/`create-draft`/`diff`/`validate` version routes, no routing metadata edit, no asset deletion (`DELETE /api/templates/assets/{sha256}`) or binary preview proxy (`GET /api/templates/assets/{sha256}`), and no CSV-batch routes on `/api/v1/*`. Those paths return `404`/`405`.
- Drafts never render or deliver. Rendering/validation requires `enabled = true` + `active_version_id`; delivery requires the same for the email template and every attachment PDF template.
- `preview` works for drafts and published versions (it does not require `enabled`), but it is SVG-only.

## Output modes (`POST /render` / `render_pdf` only)

| | `output: "stream"` (default) | `output: "artifact"` |
| --- | --- | --- |
| Open API `200` | `application/pdf` bytes + `Content-Disposition`, `X-Template-Version-Id`, `X-Render-Ms`, `X-Page-Count`, `X-Pdf-Bytes`, `X-Billed-Pdf`, `X-Idempotent-Replay`, `X-Request-Id`, `X-RateLimit-*` | `application/json`: `requestId`, `templateId`, `templateVersionId`, `downloadFilename`, `artifactBytes`, `pageCount`, `renderMs`, `billedPdf`, `idempotentReplay`, `downloadUrl`, `downloadUrlExpiresInSecs` (900), `artifactExpiresAt`, `artifactExpired`; same telemetry headers, no `Content-Disposition` |
| MCP `render_pdf` | `structuredContent`: `filename`, `templateId`, `templateVersionId`, `pageCount`, `renderMs`, `pdfBytes`, `billedPdf`, `idempotentReplay`, `delivery:"embedded_resource"`, `embeddedPdf:true`, `requestId`, `rateLimit`; content: text + embedded `resource` (`application/pdf`, base64, `urn:pdfpost:pdf:<requestId>`) | `structuredContent`: the upstream JSON **unchanged**; content: text + `resource_link` (`uri` = `downloadUrl`, `name` = `downloadFilename`, `mimeType: application/pdf`, `size` = `artifactBytes`); no embedded PDF, no locally invented fields |
| Use when | Client/harness consumes MCP embedded resources or raw PDF bytes | The harness needs a URL; some harnesses only show embedded resources as diagnostics |
| Storage / expiry | None; bytes only, no URL | PDFPost R2 object under `artifacts/temp/<workspace>/render-<requestId>.pdf`, **24 h**; presigned GET **15 min**; fetch immediately |
| Failure semantics | Render failure → error, quota released | If R2 is not configured → `503 asset_storage_not_configured`; upload/presign failure → `503 artifact_write_failed` (quota reservation released); never returns a partial URL |

- `output` applies **only** to `POST /api/v1/render` / `render_pdf`. `preview`, `render/batch`, `deliver*`, and `validate` do not take it (batch renders ZIP via `get_job`; deliveries send mail).
- MCP stores nothing and hosts no download route; `/api/artifacts/*` returns 404. There is no `savePath` or `includePdfBase64` parameter.
- `downloadUrl` is a bearer-like capability: do not log, post, or share it. Prefer the shortest time between issue and download.
- `output` is part of the idempotency request hash for `artifact` (and differs from `stream`): switching modes with the same key returns `409 idempotency_key_payload_mismatch`.

## Idempotency and retries

- Supported on `POST /render`, `POST /render/batch`, `POST /deliver`, `POST /deliver/batch` via header `Idempotency-Key` (max 128 chars) or MCP `idempotencyKey`. Keys are scoped per workspace + endpoint.
- **24-hour replay window.** Same key + same payload within 24 h → the original result is replayed: `render` in `stream` mode returns the PDF with `X-Billed-Pdf: 0` and `X-Idempotent-Replay: true`; in `artifact` mode it returns the artifact JSON with `billedPdf: 0`, `idempotentReplay: true`, and a freshly signed 15-minute URL (if the artifact is gone it re-renders deterministically without charging); `render/batch` and `deliver*` return the original `202` body (same `jobId`, no re-enqueue, no new charge).
- **Same key + different payload** → `409 idempotency_key_payload_mismatch` (`billed: false`). For `render`, `output` is part of the hash in `artifact` mode; for `deliver*`, the canonical request body is hashed — send the identical JSON on retries (including slot-ordered `attachments` arrays and each slot's `data`).
- **Concurrent same-key request** while the first is still in flight → `409 idempotency_key_in_progress` (`retryAfterSecs: 2`); retry shortly, or simply poll your job if the first call may have succeeded.
- **Failures release the key** (validation errors, quota errors, upstream errors, billing failures): retry with the same key and payload after fixing the cause. A completed request is replayed for 24 h; after expiry the same key is treated as new.
- **Never blindly retry a billed call** without an idempotency key, and never silently switch payload/key. `render_pdf` stream mode with no key, and `deliver*` without a key, can charge twice.
- `validate`, `preview`, reads, and `get_job` are safe to retry (validate/preview are not billed; reads are idempotent). `create_*` are not idempotent: after a timeout/abort, read the template/versions to see whether the write landed before retrying. `update_*` are full replacements (repeating the same body is safe), but they have no idempotency key — read the version to confirm after an ambiguous failure.
- The MCP server **does not auto-retry** any upstream request. On `429`, honor `retryAfterSecs` / `Retry-After`; on `upstream_timeout`/`upstream_network`, use a backoff and a stable idempotency key for billed calls.
- Full matrix and error-specific playbooks: [errors-and-retries.md](references/errors-and-retries.md).

## Plans, quotas, and limits at a glance

| Plan | Max batch | Workspace RPM | Email delivery | PDF templates |
| --- | ---: | ---: | --- | --- |
| Free | 10 | 20 | No | 10 |
| Pro | 100 | 45 | Yes | no cap |
| Business | 200 | 90 | Yes | no cap |

- Rate limits are per workspace over a **60-second sliding window**; every response carries `X-RateLimit-Limit/Remaining/Reset` (reset in seconds). Exceeding → `429 rate_limit_exceeded` with `retryAfterSecs`, `limitRpm`, `billed: false`, and `Retry-After`.
- Preview rate limit: **30 runs/hour/workspace** → `429 preview_rate_limit_exceeded`. Persistent asset upload-token rate limit: **30 requests/min/workspace**. Batch-token issue rate: **60 requests/min/workspace**.
- Quotas: `render` = 1 PDF quota per PDF; email = `1 + unique cc` email quota per sent message + 1 PDF quota per active non-skipped attachment. `validate` and SVG previews consume 0. Exhaustion → `429 quota_exceeded` with `metric: "pdf" | "email"` and `upgradeUrl`.
- Versions ≤ 25; logs ≤ 100 rows (default 20); `cc` ≤ 50 (≤ 51 recipients total); attachment slots ≤ 10; rendered attachments ≤ 18 MiB/message; sync render ≤ 50 pages, batch item ≤ 100 pages; batch body documented ≤ 32 MiB but the **effective Open API request body limit is currently ~2 MiB** (API default; larger bodies → HTTP `413`, MCP `http_413` — this also caps large draft payloads, so keep the whole request under ~2 MiB); PDF scene JSON ≤ 2 MiB; `sampleData`/email `bodyContent` ≤ 512 KiB; `filenameRule` ≤ 240 chars; idempotency 24 h; artifact URL 15 min / artifact 24 h.
- Workspace limits: ≤ 50 active API keys, ≤ 50 mail routing rules; ≤ 10 workspaces per user (≤ 1 owned Free workspace).
- Current plans are only `free`, `pro`, and `business` ("Scale" appears in some tool descriptions but does not exist). Complete tables, including payload/field limits: [limits-and-plans.md](references/limits-and-plans.md).

## Errors and self-correction

- **Open API error body**: `{ "error": "<code>", "message": "...", "requestId": "..." }` plus contextual fields (`requiredScope`, `retryAfterSecs`, `limitRpm`, `billed`, `upgradeUrl`, `maxBatchSize`, `maxCc`, `actualBytes`/`maxBytes`, `fields[]`, `errors[]`, `metric`, `maxPdfTemplates`, `maxActiveKeys`...). `429` responses also include `Retry-After`.
- **JSON parser rejections are plain text, not this JSON**: malformed JSON (`400`), wrong `Content-Type` (`415`), missing required fields or wrong JSON types (`422`), and bodies over the ~2 MiB limit (`413`) are rejected before the request handler and return a plain-text body without `error`/`requestId`/`hint`. Over MCP these come through as tool errors `http_400`/`http_413`/`http_415`/`http_422` with the upstream text as `message` (no hint). Read the HTTP status and message; fix the payload shape.
- **MCP tool failures** do not throw JSON-RPC errors: they return `isError: true` with `structuredContent` = the upstream error body + `httpStatus`, `requestId`, `rateLimit`, `retryAfterSecs`, and a `hint`; `content[0].text` repeats `PDFPost API error (HTTP <status>, <code>, requestId=...)`, the hint, and JSON. Read the hint and `structuredContent` and self-correct; the session stays usable.
- **MCP transport failures** are `isError: true` with `error` in `upstream_timeout | upstream_network | upstream_aborted | upstream_invalid_response` and `retryable` (`false` only for aborted). Local MCP failures include `invalid_artifact_response` (bad/missing `downloadUrl` from upstream) and `internal_error`.
- **MCP HTTP-layer errors** (before JSON-RPC) return JSON `{error, message}`: `401 unauthorized` + `WWW-Authenticate: Bearer realm="pdfpost-mcp"`, `403 forbidden_origin`, `405 method_not_allowed` (GET/DELETE), `500 configuration_error`/`internal_error`. Harnesses surface these as connection/request failures, not tool errors.

| Symptom | Fix |
| --- | --- |
| `401 unauthorized` / `invalid_api_key` / `api_key_revoked` / `api_key_expired` | Check the key is 47 chars with no whitespace, active and unexpired; in DSH ensure `expandTemplates: true`; in Cursor/Windsurf ensure the env var is set before start. |
| `403 insufficient_scope` (`requiredScope`) | Add that scope to the key in the console (or use a key that has it). `validate` needs `render` **or** `templates:read`. |
| `403 plan_email_not_supported` | Email features need Pro/Business; upgrade in the console (`upgradeUrl`). |
| `403 forbidden_origin` (MCP) | Browser `Origin` denied by default; use a CLI/server client or have the operator allowlist the origin. |
| `404 not_found` | Wrong id, deleted, or belongs to another workspace; re-list and re-check. `404` on `/api/artifacts`, publish/delete routes, or console-only paths is expected. |
| `409 draft_already_exists` / `template_version_not_draft` | One draft per template; update the existing draft or ask a human to publish/delete it. Keep the draft's version id to `PUT`; only `draft` is writable. |
| `409 idempotency_key_payload_mismatch` / `idempotency_key_in_progress` | Reuse the exact original payload, or use a new key for a genuinely new request. If in progress, wait ~2 s and poll/retry. |
| `422 schema_validation_failed` (`fields[]`) / `template_schema_invalid` (`errors[]`) | Fix `data` field paths / template schema; no quota consumed. `validate_render` is the free pre-check. |
| `429 rate_limit_exceeded` / `preview_rate_limit_exceeded` / `quota_exceeded` | Wait `retryAfterSecs`/`Retry-After` and back off; for `quota_exceeded` check `get_workspace` quota or upgrade; do not loop. |
| `503 asset_storage_not_configured` / `artifact_write_failed` | R2 storage not configured for artifacts, batch, or persistent template assets; no quota charged. Use `output: "stream"` for sync renders, or retry after the operator fixes storage. `deliver` may return `503 service_unavailable` if payload storage is unconfigured. |
| `413` / MCP `http_413` (body too large) | The current API body limit is ~2 MiB (documented batch body is 32 MiB). Split the batch or reduce `data`/`recipients` per request; MCP's 36 MiB body cap does not raise the upstream limit. |
| `upstream_timeout` / `upstream_network` | Retry with backoff; for large renders raise `PDFPOST_MCP_UPSTREAM_TIMEOUT_MS` (up to 600000) and the client tool timeout; pass the same idempotency key for billed calls. |

Full code matrix, billed/retryable classification, idempotency semantics, and playbooks: [errors-and-retries.md](references/errors-and-retries.md).

## Read when…

| File | Read it when |
| --- | --- |
| [references/mcp-connection.md](references/mcp-connection.md) | Setting up DSH/Claude Code/Codex/Cursor/VS Code/Cline/Windsurf/Devin, calling MCP with raw JSON-RPC, reading results/errors, or troubleshooting 401/403/405/origin/timeouts. |
| [references/open-api-endpoints.md](references/open-api-endpoints.md) | You need all 31 endpoints: method, path, scope, plan, query/body params with constraints, response shapes, headers, pagination, and full request/response examples for validate/render/batch-token/batch/deliver/jobs. |
| [references/mcp-tools.md](references/mcp-tools.md) | You need the 31 tools: params, defaults, strict-schema limits, annotations, result shapes, and how each maps to an endpoint. |
| [references/auth-and-scopes.md](references/auth-and-scopes.md) | Creating/revoking keys, choosing scopes, plan gating, key format, headers, source attribution, and secret-handling rules. |
| [references/errors-and-retries.md](references/errors-and-retries.md) | Handling a specific error code, deciding whether a retry is safe/billed, designing idempotent retries, 429/Retry-After, artifact URL safety, or self-correction playbooks. |
| [references/limits-and-plans.md](references/limits-and-plans.md) | Checking plan entitlements, quotas, rate limits, payload/field limits, template limits, batch/preview/log limits, and their sources. |
| [examples/README.md](examples/README.md) | You want copy-ready curl scripts, JSON request bodies, MCP JSON-RPC bodies, and an error-handling sample. |

## Related skills

- [pdfpost](../pdfpost/SKILL.md) — entry point, system model, lifecycle, and hard rules.
- [pdfpost-pdf-templates](../pdfpost-pdf-templates/SKILL.md) — scene JSON v2 layout, controlled Shopify Liquid bindings, computed formulas, images/assets, validation limits.
- [pdfpost-email-templates](../pdfpost-email-templates/SKILL.md) — email template JSON, separated email and per-slot PDF schemas, attachments, routing/channels, delivery receipts.
