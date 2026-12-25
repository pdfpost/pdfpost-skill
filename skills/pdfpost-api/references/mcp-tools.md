# MCP Tools — All 31

> **When to read this:** when calling PDFPost through the hosted MCP server (`mcp__pdfpost__<tool>`), checking a tool's parameters/defaults/limits, deciding between two similar tools, or reading tool results and errors. For transport/client setup, see [mcp-connection.md](mcp-connection.md). For raw HTTP, see [open-api-endpoints.md](open-api-endpoints.md).

## Naming, server info, and shared conventions

- Server: `serverInfo` = `{name: "pdfpost-mcp", title: "PDFPost", version: "0.1.0"}`, website `https://pdfpost.app`. The server also sends MCP `instructions` summarizing the draft-only boundary and workflows (visible in `initialize` results in most clients).
- Tool names have no prefix on the wire: `get_workspace`, `render_pdf`, etc. Most harnesses display them as **`mcp__pdfpost__<tool>`** (e.g. `mcp__pdfpost__render_pdf`), where `pdfpost` is the MCP server name configured by the client (`serverName: pdfpost`, `mcpServers.pdfpost`, `[mcp_servers.pdfpost]`). The underlying tool name is always the bare name.
- All 31 tools map 1:1 to the 31 Open API endpoints. Each sends `Authorization: Bearer <key>`, `Accept: application/json` (except stream render, `application/pdf`), `X-PDFPost-Source: mcp`, `User-Agent: PDFPost-MCP/0.1.0`. The client never sets `X-PDFPost-Source` or the key in tool arguments.
- **Strict input schemas**: every tool uses a strict Zod object. Unknown arguments, missing required fields, wrong types, and out-of-range values are rejected by the MCP SDK **before** any upstream call (the call returns `isError: true`). Optional fields are `.optional()` only, **not nullable** — omit an optional field rather than sending `null`, except `computed` (explicitly `object | null`) and fields noted as nullable.
- Common scalar limits: IDs (`templateId`, `versionId`, `emailTemplateId`, `jobId`, etc.) 1..=128 chars; `limit` 1..=100; `idempotencyKey` 1..=128; `batchToken` 1..=8192; `q` ≤ 512; `cursor` ≤ 2048; `tz` ≤ 64; `locale` ≤ 32; `schemaVersion` 1..=10; `filename` limits per tool.
- **ID naming convention (strict, zero-alias):** PDF template and render tools take and return `templateId`; email template and delivery tools take and return `emailTemplateId`; PDF attachment slots inside email templates and deliveries use `pdfTemplateId` / `pdfVersionId`.
- Idempotent retries: pass `idempotencyKey` on `render_pdf`, `render_pdf_batch`, `deliver_email`, `deliver_email_batch`, and reuse the exact same key + arguments. The MCP server does **not** auto-retry upstream calls.
- Read tools (`get_*`, `list_*`, `validate_render`) have annotations `readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true`; write tools have `readOnlyHint: false, destructiveHint: false, openWorldHint: true`; only `update_pdf_template_draft` / `update_email_template_draft` set `idempotentHint: true`. `preview_pdf_template_version` is `readOnlyHint: false` because it writes an audit log.
- No tool can publish, enable, disable, delete, duplicate, delete workspace assets, or edit template metadata/routing; no tool can create keys/workspaces. Persistent template assets (`asset:<sha256>`) can be uploaded/confirmed with `templates:write`. See "Draft-only boundary" in [SKILL.md](../SKILL.md).

## Master table

| # | Tool | Open API endpoint | Scope / plan | Purpose |
| :---: | --- | --- | --- | --- |
| 1 | `get_workspace` | `GET /workspace` | `workspace:read` | Workspace/plan/quota/entitlements + key scopes handshake |
| 2 | `get_overview` | `GET /overview` | `workspace:overview` | KPIs, trends, source split, alerts, template counts |
| 3 | `list_pdf_templates` | `GET /templates` | `templates:read` | Discover PDF templates (default `status=enabled`) |
| 4 | `get_pdf_template` | `GET /templates/{id}` | `templates:read` | Template metadata, `inputSchema`, metrics, references |
| 5 | `create_pdf_template` | `POST /templates` | `templates:write` | Create unlaunched template + initial draft (`layout` or `sourceLibraryId`) |
| 6 | `list_pdf_template_versions` | `GET /templates/{id}/versions` | `templates:read` | Latest ≤25 versions, draft first |
| 7 | `get_pdf_template_version` | `GET /templates/{id}/versions/{version_id}` | `templates:read` | Full version content (`layout`, `variables`, `computed`, `sampleData`, ...) |
| 8 | `create_pdf_template_version` | `POST /templates/{id}/versions` | `templates:write` | Create draft version: direct `layout` or clone `sourceVersionId` |
| 9 | `update_pdf_template_draft` | `PUT /templates/{id}/versions/{version_id}` | `templates:write` | Full-replacement update of a `draft` version |
| 10 | `preview_pdf_template_version` | `POST /templates/{id}/versions/{version_id}/preview` | `templates:read` | SVG preview (0 PDF quota, 30/hour) |
| 11 | `create_pdf_template_asset_upload_token` | `POST /templates/assets/upload-token` | `templates:write` | Step 1 of 2: signed PUT slot for persistent template asset (static `image/webp` or `image/svg+xml`, unified ≤ 5 MiB; 30/min/ws) |
| 12 | `confirm_pdf_template_asset_upload` | `POST /templates/assets/confirm` | `templates:write` | Step 2 of 2: verify, dedupe & persist as `asset:<sha256>` (delete stays console-only) |
| 13 | `get_pdf_template_logs` | `GET /templates/{id}/logs` | `logs:read` | Recent PDF template audit logs (≤100) |
| 14 | `list_email_templates` | `GET /email-templates` | `templates:read` + Pro+ | Discover email templates (default `status=enabled`) |
| 15 | `get_email_template` | `GET /email-templates/{id}` | `templates:read` + Pro+ | Metadata, routing summary, email `inputSchema`, per-slot PDF attachment schemas, metrics |
| 16 | `create_email_template` | `POST /email-templates` | `templates:write` + Pro+ | Create unlaunched email template + initial draft |
| 17 | `list_email_template_versions` | `GET /email-templates/{id}/versions` | `templates:read` + Pro+ | Latest ≤25 email versions |
| 18 | `get_email_template_version` | `GET /email-templates/{id}/versions/{version_id}` | `templates:read` + Pro+ | Full email version content |
| 19 | `create_email_template_version` | `POST /email-templates/{id}/versions` | `templates:write` + Pro+ | Create email draft version (direct or clone) |
| 20 | `update_email_template_draft` | `PUT /email-templates/{id}/versions/{version_id}` | `templates:write` + Pro+ | Full-replacement update of an email `draft` version |
| 21 | `get_email_template_logs` | `GET /email-templates/{id}/logs` | `logs:read` + Pro+ | Recent email logs (≤100, recipients masked) |
| 22 | `list_email_template_attachments` | `GET /email-templates/{id}/attachments` | `email` / `templates:read` / `templates:write` + Pro+ | Attached PDF slots, binding mode, deliverability & per-slot schemas (no PDF drafts) |
| 23 | `get_email_template_attachment` | `GET /email-templates/{id}/attachments/{pdf_template_id}` | `email` / `templates:read` / `templates:write` + Pro+ | Attached PDF detail, binding slots, schema & ≤25 published/active versions |
| 24 | `get_email_template_attachment_version` | `GET /email-templates/{id}/attachments/{pdf_template_id}/versions/{pdf_version_id}` | `email` / `templates:read` / `templates:write` + Pro+ | Full metadata & JSON for a published/active attached PDF version |
| 25 | `validate_render` | `POST /validate` | `render` **or** `templates:read` | Zero-charge dry-run validation (object or array; keep the request body under the effective ~2 MiB API limit) |
| 26 | `create_render_batch_token` | `POST /render/batch-token` | `render` | Temporary WebP/SVG upload slots (static `image/webp` or `image/svg+xml`, ≤ 5 MiB, ≤ 200) |
| 27 | `render_pdf` | `POST /render` | `render` | Sync single PDF; default `output:"stream"` embedded PDF, or `"artifact"` URL |
| 28 | `render_pdf_batch` | `POST /render/batch` | `render` | Async batch render → `202` + `jobId` → ZIP |
| 29 | `deliver_email` | `POST /deliver` | `email` + Pro+ | Async single email delivery → `202` + `jobId` |
| 30 | `deliver_email_batch` | `POST /deliver/batch` | `email` + Pro+ | Async batch email delivery → `202` + `jobId` |
| 31 | `get_job` | `GET /jobs/{job_id}` | `render` / `email` by `jobType` | Poll render/delivery jobs; errors, billing, download URL |

## Workspace and overview

### `get_workspace`

No arguments (`{}`). Returns the `GET /workspace` body as `structuredContent`: `workspace {id, name, planCode, billingCycle, subscriptionStatus, createdAt, quota, entitlements}`, `apiKey {id, keyPrefix, scopes, expiresAt}`. Call first to confirm plan, quota, and scopes before email/render tools.

### `get_overview`

| Param | Type | Default | Notes |
| --- | --- | --- | --- |
| `range` | `"24h" \| "3d" \| "7d" \| "30d"`? | `7d` | Invalid → upstream `400 invalid_template_params` |
| `tz` | string? (1..=64) | `UTC` | IANA zone; invalid → `400 invalid_template_params` |

Free workspaces return `null` email fields and `emailSupported: false`.

## PDF template reads

### `list_pdf_templates`

| Param | Type | Default | Notes |
| --- | --- | --- | --- |
| `q` | string? (≤512) | — | Name/description keyword (case-insensitive) |
| `category` | `trade \| logistics \| finance \| general \| other`? | — | Omit or no filter for all |
| `status` | `all \| enabled \| disabled \| unlaunched \| has_draft`? | `enabled` | **Default hides drafts/unlaunched/disabled**; pass `status=all` to see them |
| `cursor` | string? (≤2048) | — | Opaque `nextCursor` from a previous response |
| `limit` | int? (1..=100) | 50 (upstream) | Page size |

Returns `{items, nextCursor}`. Each item includes `templateId`, `status`, `activeVersionId`, `draftVersionId`, `variables[]` (flat hints), `usage30d`. Use `get_pdf_template` for `inputSchema`.

### `get_pdf_template`

| Param | Type | Notes |
| --- | --- | --- |
| `templateId` | string (1..=128) | Required |

Works for enabled, disabled, unlaunched, and draft templates; unlaunched/draft-only templates return their draft schema. Returns full `inputSchema` (closed JSON Schema), `variables`, `computedSummary`, `metrics30d`, `referencedByEmailTemplates`, creator/updater summaries.

### `list_pdf_template_versions`

| Param | Type | Notes |
| --- | --- | --- |
| `templateId` | string (1..=128) | Required |

Returns `{templateId, hasDraft, limit: 25, items}`. No pagination cursor. Draft first, then `versionNumber` desc, `createdAt` desc. Read `id` and `status` to choose a version for rendering/preview/update.

### `get_pdf_template_version`

| Param | Type | Notes |
| --- | --- | --- |
| `templateId` | string (1..=128) | Required |
| `versionId` | string (1..=128) | Required |

Returns `id`, `status`, `kind`, `schemaVersion`, `layout`, `variables`, `computed`, `inputSchema`, `sampleData`, `referencedAssets`, `schemaHash`, `changelog`, timestamps. **Read before updating a draft** so you can re-send `computed`/`schemaVersion`/`sampleData`/`changelog`.

### `get_pdf_template_logs`

| Param | Type | Default | Notes |
| --- | --- | --- | --- |
| `templateId` | string (1..=128) | — | Required |
| `status` | `succeeded \| failed \| processing`? | — | Filter |
| `channel` | `pdf \| email`? | — | Filter: calls involving this template |
| `source` | `api \| agent \| console`? | — | Filter |
| `limit` | int? (1..=100) | 20 | Hard cap 100; plan retention applies |

Returns `{templateId, retentionDays, limit, maxLimit: 100, items[]}`. Rows include `apiKeyPrefix`, timings, `billedPdf`/`billedEmail`, `isBilled`, `source`, `requestId`, `jobId`, `errorCode`. No payload data.

## PDF template writes

### `create_pdf_template`

| Param | Type | Required | Notes |
| --- | --- | --- | --- |
| `name` | string (1..=80) | yes | Trimmed |
| `description` | string? (≤500) | no | |
| `category` | enum (see list) | no | Upstream default `trade` |
| `sourceLibraryId` | string? (1..=128) | no | Clone official library template; **mutually exclusive with `layout`** (`400 invalid_template_params`) |
| `locale` | string? (1..=32) | no | Library locale for clone mode (e.g. `zh-CN`) |
| `changelog` | string? (≤500) | no | Omitted → server default |
| `schemaVersion` | int? (1..=10) | no | Default 2 |
| `layout` | object? | no | `{unit, page, fonts, pages}`; omit + no `sourceLibraryId` → blank A4 v2 |
| `variables` | object? | no | Default `{}` |
| `computed` | object \| null? | no | |
| `sampleData` | object? (≤512 KiB) | no | Default `{}` |

Creates `status:"unlaunched"`, `enabled:false`, plus initial draft. Returns `201` body (`templateId`, `draftVersionId`, `varCount`, `paginationMode`, `latestChangelog`, ...). Never publishes/enables. `sourceLibraryId` and `layout` together fail; in blank mode variables/computed/sampleData are ignored.

### `create_pdf_template_version`

| Param | Type | Required | Notes |
| --- | --- | --- | --- |
| `templateId` | string (1..=128) | yes | |
| `sourceVersionId` | string? (1..=128) | no | Clone source, or lineage in direct mode; must exist and not be a draft; defaults to active version |
| `changelog` | string? (≤500) | no | Omitted → server default (`基于 v{n} 创建草稿` / `创建草稿`) |
| `schemaVersion` | int? (1..=10) | no | Default 2 (direct mode) |
| `layout` | object? | no | Present → **direct mode**; absent → clone mode |
| `variables` | object? | no | Direct mode; default `{}` |
| `computed` | object \| null? | no | Direct mode |
| `sampleData` | object? | no | Direct mode |

- Direct mode (`layout` present): API still resolves/validates the active version (or given `sourceVersionId`) as lineage and records it; a supplied source that doesn't exist → `404`, or is a draft → `409 draft_already_exists`. (The `sourceVersionId` parameter description saying it is "ignored" in direct mode is inaccurate; it is validated/recorded.) Direct-mode response includes `warnings[]`.
- Clone mode (no `layout`): copies the source version; source defaults to the active version; no `warnings` in the response.
- One draft per template: if a draft already exists → `409 draft_already_exists`.

### `update_pdf_template_draft`

| Param | Type | Required | Notes |
| --- | --- | --- | --- |
| `templateId` | string (1..=128) | yes | |
| `versionId` | string (1..=128) | yes | Must be the draft's version id |
| `layout` | object | **yes** | Complete replacement layout |
| `variables` | object | **yes** | Complete replacement variable map; `{}` clears |
| `schemaVersion` | int? (1..=10) | no | Omitted → API defaults to 2; re-send the existing value if not 2 |
| `computed` | object \| null? | no | **Omitted or `null` clears computed formulas**; re-send existing value to preserve |
| `sampleData` | object? | no | Omitted → **preserved** |
| `changelog` | string? (≤500) | no | Omitted → **preserved** |

Only `draft` versions are writable (`409 template_version_not_draft` otherwise). Full replacement, not a patch. Returns `{versionId, templateId, status:"draft", pageFormat, paginationMode, schemaHash, varCount, changelog, warnings, updatedAt}`.

### `preview_pdf_template_version`

| Param | Type | Required | Notes |
| --- | --- | --- | --- |
| `templateId` | string (1..=128) | yes | |
| `versionId` | string (1..=128) | yes | Any version (draft or published) |
| `format` | `"svg"`? | no | Only `"svg"` allowed; anything else is rejected |
| `data` | object? | no | Single JSON object; omitted → version `sampleData`, then generated sample |

Returns `{requestId, versionId, pages:[{page, svg, widthPt, heightPt}], totalPages, truncated, warnings, renderMs}`. Pure CPU SVG, 0 PDF quota, **30/hour/workspace**, writes an audit log. Inline `override` is not exposed on the MCP tool. `truncated` at 30 pages. Not a PDF render.

## Persistent PDF template assets (`templates:write`)

### `create_pdf_template_asset_upload_token`

| Param | Type | Required | Notes |
| --- | --- | --- | --- |
| `contentType` | `"image/webp" \| "image/svg+xml"` | yes | Strict enum |
| `contentLength` | int (1..=5242880) | yes | Exact byte length (unified 5 MiB cap for both WebP and SVG) |

Step 1 of 2 (**30 requests/min/workspace**; no plan gate). Returns `{uploadUrl, method: "PUT", requiredHeaders, uploadToken, stagingKey, maxBytes, expiresInSecs: 120, expiresAt}`. `PUT` raw bytes to `uploadUrl` with the exact `requiredHeaders` within 120 s, then call `confirm_pdf_template_asset_upload`. Tokens use a domain-separated API AAD and cannot be confirmed on console routes.

### `confirm_pdf_template_asset_upload`

| Param | Type | Required | Notes |
| --- | --- | --- | --- |
| `uploadToken` | string (1..=8192) | yes | Opaque token from `create_pdf_template_asset_upload_token` |

Step 2 of 2. Validates token ownership (`workspace_id` + `api_key:<keyId>`), staging byte length, magic bytes, dimensions/SVG safety, promotes to persistent R2 (`assets/{ws}/{sha256}.{ext}`) with per-workspace SHA-256 deduplication, and returns `{assetRef: "asset:<sha256>", sha256, mimeType, byteSize, width, height, deduplicated}`. Console-only `previewUrl` is omitted on `/api/v1`. Asset deletion remains console-only.

## Email template reads (Pro+)

Free workspaces receive `403 plan_email_not_supported` on all of these. `templates:read` required (logs: `logs:read`).

### `list_email_templates`

`q?` (≤512), `status?` (`all|enabled|disabled|unlaunched|has_draft`, default `enabled`), `cursor?` (≤2048), `limit?` (1..=100, upstream default 20). Returns `{items, nextCursor}` with `emailTemplateId`, `status`, `activeVersionId`, `activeVersionNum`, `draftVersionId`, `attachmentCount`, `schemaHash`, `attachments`, email-only `variables`, `usage30d {emailCount, deliveryRate}`.

### `get_email_template`

`emailTemplateId` (required); `versionId?` (must belong to this template; else `404`). Version resolution: `versionId` → active → draft. Returns `emailTemplateId`, metadata, masked `routing`, `metrics30d`, email-only closed `inputSchema`, `attachments` (slot details with PDF status and per-slot `inputSchema`, `variables`, `sampleData`), email `variables`, version info. Works for unlaunched/disabled templates; only delivery requires enabled+active.

### `list_email_template_versions`

`emailTemplateId` (required). Returns `{emailTemplateId, hasDraft, limit: 25, items}`; no cursor.

### `get_email_template_version`

`emailTemplateId`, `versionId` (both required). Returns `id`, `emailTemplateId`, `status`, `subject`, `bodyFormat`, `bodyContent`, `variables` (email-owned), `inputSchema` (email-only), `variableTypes`, `attachments` (full slot DTOs with per-slot `inputSchema`, `variableTypes`, `sampleData`, `variables`, `bindingMode`), `sampleData` (email-only), `schemaHash`, `changelog`, timestamps. Read before replacing a draft.

### `get_email_template_logs`

`emailTemplateId` (required); `status?` (`succeeded|failed|processing`); `source?` (`api|agent|console`); `limit?` (1..=100, default 20). **No `channel` filter.** Recipients are masked; includes `emailVersionId`, `mailChannelId`, `routingMatchedBy`, `providerMessageId`, timings, billing fields.

### `list_email_template_attachments`

`emailTemplateId` (required); `versionId?` (optional email version id; resolves `versionId → active → draft`). Scope: `email`, `templates:read`, or `templates:write` (+ Pro+). Keys with only `email` scope cannot inspect email `draft` versions (`403 insufficient_scope`). Returns `attachmentCount` and slot-ordered `items[]` with `bindingMode` (`latest|pinned`), `pinnedPdfVersionId`, `resolvedPdfVersionId`, `pdfActiveVersionId`, `hasNewerActiveVersion`, `deliverable`, `inputSchema`, `variables`, `variableTypes`, `sampleData`.

### `get_email_template_attachment`

`emailTemplateId` (required), `pdfTemplateId` (required), `versionId?` (optional email version id). Scope/guard as above. Returns `404` if `pdfTemplateId` is not attached to the resolved email version. Includes `slots[]`, resolved schema (`inputSchema`, `variables`, `variableTypes`, `computedSummary`, `sampleData`), and up to 25 published/active `versions[]` (no PDF drafts, no `draftVersionId`).

### `get_email_template_attachment_version`

`emailTemplateId` (required), `pdfTemplateId` (required), `pdfVersionId` (required), `versionId?` (optional email version id). Scope/guard as above. Returns full metadata and JSON (`layout`, `variables`, `flatVariables`, `computed`, `computedSummary`, `inputSchema`, `variableTypes`, `sampleData`, `referencedAssets`, `isCurrentActive`, `isBoundByEmailTemplate`, `boundSlotIndices`). Returns `404` for PDF drafts or unattached PDFs.

## Email template writes (Pro+)

### `create_email_template`

| Param | Type | Required | Notes |
| --- | --- | --- | --- |
| `name` | string (1..=80) | yes | |
| `description` | string? (≤500) | no | |
| `mailBindingType` | `"rule" \| "channel"`? | no | Required if an ID is given; `rule` needs `mailRoutingRuleId`, `channel` needs `mailChannelId`; the other must be omitted |
| `mailRoutingRuleId` | string? (1..=128) | no | Must exist in workspace |
| `mailChannelId` | string? (1..=128) | no | Must exist in workspace |
| `subject` | string? (≤500) | no | No `\r`/`\n`/`\0`; interpolation validated |
| `bodyFormat` | `html \| text \| markdown`? | no | Upstream default `html` |
| `bodyContent` | string? (≤524288) | no | ≤512 KiB |
| `variables` | object? | no | Email types `string\|number\|boolean\|date\|enum` |
| `attachments` | slot[]? (≤10) | no | Slot: `{pdfTemplateId, pdfVersionId?, filenameRule}` (duplicate `pdfTemplateId` allowed by slot order); PDFs must be enabled + active |
| `sampleData` | object? | no | Email-only, ≤512 KiB |
| `changelog` | string? (≤500) | no | Default `初始草稿` |

Creates unlaunched + initial draft. Returns `emailTemplateId`, `draftVersionId`, `status:"unlaunched"`, `enabled:false`, `varCount`, `attachmentCount`, `schemaHash`, routing fields, `latestChangelog`.

### `create_email_template_version`

| Param | Type | Required | Notes |
| --- | --- | --- | --- |
| `emailTemplateId` | string (1..=128) | yes | |
| `sourceVersionId` | string? (1..=128) | no | Clone source; must not be a draft; defaults to active version |
| `subject` | string? (≤500) | no | Any direct content field triggers **direct mode** |
| `bodyFormat` | `html \| text \| markdown`? | no | Direct mode; default `html` |
| `bodyContent` | string? (≤524288) | no | Direct mode; default `""` |
| `variables` | object? | no | Direct mode; default `{}` |
| `attachments` | slot[]? (≤10) | no | Direct mode; default `[]` |
| `sampleData` | object? | no | Direct mode; default `{}` |
| `changelog` | string? (≤500) | no | Omitted → server default |

Direct mode requires at least one of `subject` / `bodyFormat` / `bodyContent` / `variables` / `attachments`. Passing only `sampleData` and/or `changelog` is treated as **clone mode** (source defaults to active; no content fields and no active version → `400 invalid_template_params`). Clone mode returns `droppedAttachments` (attachments dropped as ineligible) and has no `warnings`. Existing draft / clone source is draft → `409 draft_already_exists`; missing source → `404 not_found`.

### `update_email_template_draft`

| Param | Type | Required | Notes |
| --- | --- | --- | --- |
| `emailTemplateId` | string (1..=128) | yes | |
| `versionId` | string (1..=128) | yes | Must be a `draft` |
| `subject` | string (≤500) | **yes** | Complete subject; no CR/LF/NUL |
| `bodyFormat` | `html \| text \| markdown` | **yes** | |
| `bodyContent` | string (≤524288) | **yes** | Complete body ≤512 KiB |
| `variables` | object | **yes** | Complete email-owned variable map; `{}` clears |
| `attachments` | slot[]? (≤10) | no | **Omitted → `[]` (clears all)**; pass existing slots to preserve |
| `sampleData` | object? | no | **Omitted → `{}` (clears)**; pass existing sampleData to preserve |
| `changelog` | string? (≤500) | no | **Omitted → `""` (clears)**; pass existing changelog to preserve |

Full replacement; only `draft` versions (`409 template_version_not_draft`). Returns `{emailTemplateId, versionId, schemaHash, varCount, attachmentCount, changelog, updatedAt}`.

## Validation, upload slots, and rendering

### `validate_render`

| Param | Type | Required | Notes |
| --- | --- | --- | --- |
| `templateId` | string (1..=128) | yes | Must be enabled with an active version (`400 template_disabled` otherwise) |
| `versionId` | string? (1..=128) | no | Defaults to active; draft → `400 template_version_not_published` |
| `batchToken` | string? (1..=8192) | no | Needed when `data` references `tmp:` images |
| `data` | object \| object[] (non-empty) | yes | Batch array size ≤ `max_batch_size`; each item must be an object |
| `strict` | boolean? | no | Default `false`; `true` rejects unknown fields |

Scope: `render` **or** `templates:read`. 0 quota, no audit. Returns `{valid:true, requestId, templateId, versionId, recordCount, remoteImages, tempAssets, unknownFields, billed:false}` or `422 schema_validation_failed` with `fields[]`. Run this before `render_pdf`/`render_pdf_batch`.

### `create_render_batch_token`

| Param | Type | Required | Notes |
| --- | --- | --- | --- |
| `existingBatchToken` | string? (1..=8192) | no | Append slots to the same batch |
| `files` | array (1..=200) | yes | Each `{clientRef, contentType, contentLength}` |
| `files[].clientRef` | string (1..=120) | yes | Caller reference |
| `files[].contentType` | `"image/webp"` literal | yes | Only `image/webp` |
| `files[].contentLength` | int (1..=5242880) | yes | Exact byte length |

Returns `{batchId, batchToken, slots:[{clientRef, fileId, kind, key, uploadUrl, method:"PUT", requiredHeaders}], putExpiresInSecs:120, tokenExpiresInSecs:900, maxImageBytes:5242880}`. Upload the exact bytes with `requiredHeaders` (`Content-Type: image/webp` or `image/svg+xml`; `Content-Length` is part of the signature, so the body length must equal `contentLength`) before 120 s; use `batchToken` + `tmp:{batchId}/{fileId}.{webp|svg}` within 900 s. Rate limit: 60 token requests/min/workspace; R2 must be configured (`503 asset_storage_not_configured`).

### `render_pdf`

| Param | Type | Required | Notes |
| --- | --- | --- | --- |
| `templateId` | string (1..=128) | yes | Enabled + published active version |
| `data` | object | yes | Single object matching `inputSchema`; arrays rejected |
| `versionId` | string? (1..=128) | no | Defaults to active; drafts rejected |
| `batchToken` | string? (1..=8192) | no | For `tmp:` images |
| `filename` | string? (≤160) | no | Output filename; upstream sanitizes/caps at 120 chars incl. `.pdf`; MCP stream metadata `filename` is sanitized to ≤140 chars with `.pdf` and unsafe chars replaced |
| `output` | `"stream" \| "artifact"`? | no | **Default `"stream"`**; the tool always sends `output` (default resolved to `"stream"`) upstream |
| `idempotencyKey` | string? (1..=128) | no | Sent as `Idempotency-Key`; 24 h replay |

Result (`output:"stream"`): `structuredContent` = `{filename, templateId, templateVersionId, pageCount, renderMs, pdfBytes, billedPdf, idempotentReplay, delivery:"embedded_resource", embeddedPdf:true, requestId?, rateLimit?}`; `content` = text summary + embedded `resource` (`uri: "urn:pdfpost:pdf:<requestId|templateId:filename>"`, `mimeType: "application/pdf"`, `blob`: base64 PDF). No URL, no storage.

Result (`output:"artifact"`): `structuredContent` = upstream JSON **unchanged** (`requestId`, `templateId`, `templateVersionId`, `downloadFilename`, `artifactBytes`, `pageCount`, `renderMs`, `billedPdf`, `idempotentReplay`, `downloadUrl`, `downloadUrlExpiresInSecs`, `artifactExpiresAt`, `artifactExpired`); `content` = text summary + `resource_link {uri: downloadUrl, name: downloadFilename, description, mimeType:"application/pdf", size?}`. Missing/malformed `downloadUrl` → `isError: true`, `error:"invalid_artifact_response"`.

Billed: 1 PDF quota on a new successful render; `0` on replay (`billedPdf: 0` / `X-Billed-Pdf: 0`). Failure releases the reservation. R2 errors: `503 asset_storage_not_configured` / `503 artifact_write_failed`. Page limit 50. `filenameRule`/`savePath`/`includePdfBase64` are **not** parameters.

### `render_pdf_batch`

| Param | Type | Required | Notes |
| --- | --- | --- | --- |
| `templateId` | string (1..=128) | yes | Enabled + active version |
| `data` | object[] (min 1) | yes | `1..=max_batch_size` (Free 10 / Pro 100 / Business 200); documented body ≤32 MiB but effective API body limit is ~2 MiB (HTTP `413`/`http_413` above that); ≤100 pages/item |
| `versionId` | string? (1..=128) | no | Defaults to active; drafts rejected |
| `batchToken` | string? (1..=8192) | no | For `tmp:` images |
| `filename` | string? (≤200) | no | ZIP name (upstream sanitizes/caps at 120 chars incl. `.zip`) |
| `filenameRule` | string? (≤240) | no | Per-PDF name rule using controlled Shopify Liquid (e.g. `CI-{{ invoiceNo \| upcase }}.pdf`); MCP rejects >240 chars **before** calling the API |
| `idempotencyKey` | string? (1..=128) | no | Replays the original `202` for 24 h |

Returns `202` body as `structuredContent`: `{jobId, requestId, status:"queued", inputFormat:"json", outputFormat:"zip", total, statusUrl, templateId, versionId}`. Poll `get_job`. Use the `maxBatchSize` from `get_workspace` (Free 10 / Pro 100 / Business 200).

## Email delivery (Pro+)

Both require `email` scope + Pro/Business, and return `202` + `jobId` with `pollUrl` (relative `/api/v1/jobs/<jobId>`). Delivery payloads strictly separate email-owned `data` (used for `subject`, `bodyContent`, and attachment `filenameRule`) from slot-ordered PDF attachment data `attachments: [{pdfTemplateId, data?}]`. Pass `data: {}` on any slot to skip validating, rendering, attaching, and billing that PDF. There is no runtime attachment override.

### `deliver_email`

| Param | Type | Required | Notes |
| --- | --- | --- | --- |
| `emailTemplateId` | string (1..=128) | yes | Enabled + active version |
| `versionId` | string? (1..=128) | no | Defaults to active; explicit draft → `400 invalid_template_params` |
| `to` | email string | yes | Single recipient |
| `cc` | email[]? (≤50) | no | `to + cc <= 51`; each unique CC counts as 1 email quota credit |
| `replyTo` | email string? | no | |
| `data` | object? | no | Default `{}`; email-owned variables only (subject, body, attachment `filenameRule`) |
| `attachments` | array? (≤10) | no | Slot-ordered `[{pdfTemplateId, data?}]` matching the template version slots exactly; pass `data: {}` to skip a slot; omit or `[]` only when the template has 0 slots |
| `channelId` | string? (1..=128) | no | Mutually exclusive with `routingRuleId` |
| `routingRuleId` | string? (1..=128) | no | Mutually exclusive with `channelId` |
| `idempotencyKey` | string? (1..=128) | no | 24 h replay of the original `202` |

Returns `202` body (current API): `{jobId, requestId, status:"queued", pollUrl, estimatedAttachments}` (`estimatedAttachments` counts active non-skipped slots). Poll `get_job` for the delivery receipt. Quota reserved `(active non-skipped PDFs, 1 + unique cc emails)`; charged only on successful send/acceptance; failures release.

### `deliver_email_batch`

| Param | Type | Required | Notes |
| --- | --- | --- | --- |
| `emailTemplateId` | string (1..=128) | yes | Enabled + active version |
| `versionId` | string? (1..=128) | no | As above |
| `recipients` | array (min 1) | yes | `1..=max_batch_size` (Pro 100 / Business 200); each `{to, cc? (≤50), replyTo?, data?, attachments?: [{pdfTemplateId, data?}]}` (no top-level `attachments` field; email quota is `1 + unique cc` per sent recipient) |
| `channelId` | string? (1..=128) | no | Mutually exclusive with `routingRuleId` |
| `routingRuleId` | string? (1..=128) | no | Mutually exclusive with `channelId` |
| `idempotencyKey` | string? (1..=128) | no | 24 h replay |

Returns `202` body: `{jobId, requestId, status:"queued", total, pollUrl}`. Any invalid recipient/schema rejects the whole batch (`422 schema_validation_failed`, 0 quota). Poll `get_job`; `deliverySummary` and per-item errors are on the job.

## Jobs

### `get_job`

| Param | Type | Required | Notes |
| --- | --- | --- | --- |
| `jobId` | string (1..=128) | yes | From `render_pdf_batch`, `deliver_email`, or `deliver_email_batch` |

Scope is enforced by `jobType`: `batch_render` needs `render`; `single_deliver`/`batch_deliver` need `email` (plus Pro+ for creation; the job read itself enforces the matching scope). Returns the `GET /jobs/{id}` body: `status` (`queued|processing|assembling|succeeded|partial_failed|failed`), `total`, `completed`, `failed`, `progressPct`, `billed {pdf,email}`, `downloadUrl` (batch render only; fresh 15-min URL, ZIP 24 h), `artifactExpiresAt`, `artifactExpired`, `errors[]` (≤100), `totalErrors`, `deliverySummary`, and single-delivery `messageId`/`channelId`/`routingMatchedBy`. Poll with backoff; do not tight-loop.

## How to read results and errors

- **Success (JSON tools)**: JSON body appears as a pretty-printed `text` block prefixed by a metadata line (`requestId=... · rateLimit(remaining=..., limit=..., reset=...s)`) and as `structuredContent` (set when the upstream body is a JSON object). `_meta.pdfpost` carries `{httpStatus, requestId?, rateLimit?, retryAfterSecs?}`. Read `structuredContent` for fields; use `_meta.pdfpost.requestId` for support correlation.
- **`render_pdf`**: see the two shapes above. In `stream` mode, extract the base64 PDF from `content[].type === "resource"`; in `artifact` mode, use `structuredContent.downloadUrl` (and/or the `resource_link`), not a local file path.
- **Extractor rejections** (if an upstream request is rejected before the handler): tool `isError: true` with `structuredContent = {error: "http_400" | "http_413" | "http_415" | "http_422", message: "<upstream plain text>", httpStatus}` and no `hint`; e.g. an oversized body yields `http_413`, a wrong field type yields `http_422`. MCP's strict Zod schemas catch most shape errors before calling the API.
- **Expected failures** (`isError: true`; the session stays usable): `structuredContent` = upstream error body (`error`, `message`, `requestId`, `requiredScope`, `retryAfterSecs`, `billing`, `fields`, ...) plus `httpStatus`, `requestId`, `rateLimit`, `retryAfterSecs`, telemetry, and `hint`. `content[0].text` starts with `PDFPost API error (HTTP <status>, <code>, requestId=...)`, then the hint, then JSON. Read the hint first.
- **Transport failures** (`isError: true`): `error` = `upstream_timeout \| upstream_network \| upstream_aborted \| upstream_invalid_response`, plus `message`, `tool`, `retryable` (`false` only for `aborted`), and `hint`. Timeout covers connect + response body read; aborted means the client disconnected/cancelled.
- **Local tool failures** (`isError: true`): `invalid_artifact_response` (bad/missing `downloadUrl` on artifact render), `internal_error` (unexpected server error).
- **HTTP-layer failures** (not tool results; client sees a failed MCP request): `401 unauthorized` (+ `WWW-Authenticate: Bearer realm="pdfpost-mcp"`), `403 forbidden_origin`, `405 method_not_allowed` (GET/DELETE), `500 configuration_error` / `internal_error`. `GET /` and `GET /healthz` are unauthenticated service/health endpoints.
- **Schema failures** (missing required arg, unknown arg, wrong type) are rejected by the MCP SDK before the tool body runs (`isError: true`), with no upstream call.
- No automatic retries; retry policy is yours. Use `idempotencyKey` for billed calls; honor `retryAfterSecs` on 429. Full matrix: [errors-and-retries.md](errors-and-retries.md).

## Tool-vs-endpoint differences worth knowing

| Topic | Open API | MCP |
| --- | --- | --- |
| Unknown fields | Typically ignored by serde | Rejected (`strict()` Zod schemas) |
| Optional fields | `null` accepted for optional fields | Omit; not nullable (except `computed`) |
| `render_pdf.output` | Omitted → upstream default `stream` | Tool resolves default `stream` and always sends `output` in the request body |
| `filename` | Sanitized/capped upstream (120 chars output) | Stricter pre-validation: `render_pdf` ≤160, `render_pdf_batch` ≤200, `filenameRule` ≤240 |
| Validation | `POST /validate` accepts object or array | `validate_render.data` is object or non-empty array |
| Email logs `channel` filter | Not supported | Not exposed |
| MCP body limit | n/a | 36 MiB default (`PDFPOST_MCP_MAX_BODY_BYTES`) — transport cap only; the upstream API's effective body limit is ~2 MiB, so larger tool arguments fail with `http_413` |
| Timeout | Client-defined | 60 s default upstream timeout (`PDFPOST_MCP_UPSTREAM_TIMEOUT_MS`, 5 s–600 s) |
| Error surface | JSON body + HTTP status | `isError: true` + structured content + hint (except HTTP-layer 401/403/405/500) |

> The 31 tools map 1:1 to the 31 Open API endpoints.
