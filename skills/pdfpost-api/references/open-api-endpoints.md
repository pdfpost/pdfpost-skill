# Open API Endpoints (`/api/v1/*`) — All 31

> **When to read this:** when you need the raw HTTP contract for any PDFPost endpoint: method, path, scope, plan gate, query/body parameters with types and constraints, response shape, headers, pagination, and request/response examples for validate, render, batch-token, batch render, deliver, deliver batch, and jobs. For MCP tool names and defaults, see [mcp-tools.md](mcp-tools.md).

## Global conventions

| Item | Value |
| --- | --- |
| Production base URL | `https://api.pdfpost.app/api/v1` |
| Auth | `Authorization: Bearer ppk_...` (47-char key; see [auth-and-scopes.md](auth-and-scopes.md)) |
| Request bodies | JSON, camelCase field names; `Content-Type: application/json` |
| Standard response headers | `X-Request-Id`, `Cache-Control: no-store, private`, `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset` (seconds) |
| Error body | `{ "error": "<code>", "message": "...", "requestId": "..." }` plus contextual fields (`requiredScope`, `retryAfterSecs`, `limitRpm`, `billed`, `upgradeUrl`, `fields`, `errors`, `maxBatchSize`, `maxCc`, `actualBytes`, `maxBytes`, `metric`, `maxPdfTemplates`, `maxActiveKeys`, ...) |
| Rate limit errors | `429` also includes `Retry-After` when `retryAfterSecs` is present |
| Scopes | 7 scopes; `workspace:read` always included. Per-endpoint mapping below and in [auth-and-scopes.md](auth-and-scopes.md) |
| Plan gates | Email template endpoints + `POST /deliver*` require Pro/Business (`allowEmailDelivery`); Free → `403 plan_email_not_supported` |
| Writes | **Draft-only + persistent asset upload**: create templates (unlaunched + initial draft), create/update draft versions, and upload/confirm persistent R2 template assets (`templates:write`). No publish/enable/disable/delete/duplicate/asset-delete/routing edits on `/api/v1/*` |

> **Unknown fields**: API request structs are serde structs without `deny_unknown_fields`, so a misspelled or unsupported field (for example `outputMode`, `filenameRule` on sync render, `savePath`) is generally **ignored**, not rejected. MCP tools use strict Zod schemas and reject unknown arguments. Always check field names against this document.

> **JSON parser rejections are plain text**: malformed JSON (`400`), wrong/missing `Content-Type` (`415`), missing required body fields or wrong JSON types (`422`), and body > ~2 MiB (`413`) are rejected before the handler. Their bodies are plain text (not the `{error, message, requestId}` envelope), and MCP wraps them as `http_<status>` tool errors. Every handler-level error documented below does use the JSON error envelope.

> **Request body size**: the documented batch payload limit is 32 MiB and the MCP transport allows 36 MiB, but the Open API server currently enforces a default **2 MiB** JSON body limit. Any request body above ~2 MiB is rejected with HTTP `413` before the handler runs (MCP surfaces `http_413`). Keep `data`/`recipients` payloads small and split large batches; the 32 MiB figure is not currently reachable through the API.

## Master table — 31 endpoints

| # | Method | Path | Scope | Plan | Purpose |
| :---: | --- | --- | --- | :---: | --- |
| 1 | GET | `/workspace` | `workspace:read` | any | Workspace handshake: plan, quota, entitlements, key identity/scopes |
| 2 | GET | `/overview` | `workspace:overview` | any | Overview KPIs, trends, source split, alerts, channel health, template counts |
| 3 | GET | `/templates` | `templates:read` | any | Discover PDF templates (default `status=enabled`, cursor pagination) |
| 4 | POST | `/templates` | `templates:write` | any | Create an unlaunched PDF template + initial draft (`201`) |
| 5 | GET | `/templates/{id}` | `templates:read` | any | PDF template detail, `inputSchema`, metrics, email references |
| 6 | GET | `/templates/{id}/logs` | `logs:read` | any | Recent PDF template audit logs (≤100, plan retention) |
| 7 | GET | `/templates/{id}/versions` | `templates:read` | any | PDF version list (≤25, draft first) |
| 8 | POST | `/templates/{id}/versions` | `templates:write` | any | Create PDF draft version: direct `layout` or clone `sourceVersionId` (`201`) |
| 9 | GET | `/templates/{id}/versions/{version_id}` | `templates:read` | any | Full PDF version content (`layout`, `variables`, `computed`, `sampleData`, ...) |
| 10 | PUT | `/templates/{id}/versions/{version_id}` | `templates:write` | any | Replace a PDF **draft** version (only `draft`) |
| 11 | POST | `/templates/{id}/versions/{version_id}/preview` | `templates:read` | any | Pure-SVG preview (no PDF, no quota, 30/hour) |
| 12 | POST | `/templates/assets/upload-token` | `templates:write` | any | Step 1 of 2: presign 120 s PUT slot for persistent template asset (`asset:<sha256>`) |
| 13 | POST | `/templates/assets/confirm` | `templates:write` | any | Step 2 of 2: verify, dedupe & promote template asset to persistent R2 |
| 14 | POST | `/validate` | `render` **or** `templates:read` | any | Zero-charge dry-run validation (object or array) |
| 15 | POST | `/render/batch-token` | `render` | any | Issue temporary WebP/SVG upload slots (static `image/webp` or `image/svg+xml`, ≤ 5 MiB) |
| 16 | POST | `/render` | `render` | any | Synchronous single PDF; `output: "stream"` (default) or `"artifact"` |
| 17 | POST | `/render/batch` | `render` | any | Asynchronous JSON-array batch render → ZIP (`202`) |
| 18 | GET | `/jobs/{job_id}` | `render` for `batch_render`; `email` for `single_deliver`/`batch_deliver` | delivery needs Pro+ to create | Async job status, progress, errors, billing, download URL |
| 19 | GET | `/email-templates` | `templates:read` | Pro+ | Discover email templates (default `status=enabled`) |
| 20 | POST | `/email-templates` | `templates:write` | Pro+ | Create an unlaunched email template + initial draft (`201`) |
| 21 | GET | `/email-templates/{id}` | `templates:read` | Pro+ | Email template detail: routing summary, email `inputSchema`, per-slot PDF attachment schemas, metrics |
| 22 | GET | `/email-templates/{id}/logs` | `logs:read` | Pro+ | Recent email template audit logs (≤100, recipients masked) |
| 23 | GET | `/email-templates/{id}/versions` | `templates:read` | Pro+ | Email version list (≤25, draft first) |
| 24 | POST | `/email-templates/{id}/versions` | `templates:write` | Pro+ | Create email draft version: direct content or clone (`201`) |
| 25 | GET | `/email-templates/{id}/versions/{version_id}` | `templates:read` | Pro+ | Full email version content |
| 26 | PUT | `/email-templates/{id}/versions/{version_id}` | `templates:write` | Pro+ | Replace an email **draft** version (only `draft`) |
| 27 | GET | `/email-templates/{id}/attachments` | `email` / `templates:read` / `templates:write` | Pro+ | Relationship-scoped PDF attachment slot list, binding mode, deliverability & schemas |
| 28 | GET | `/email-templates/{id}/attachments/{pdf_template_id}` | `email` / `templates:read` / `templates:write` | Pro+ | Attached PDF template detail, binding slots, schema & ≤25 published/active versions |
| 29 | GET | `/email-templates/{id}/attachments/{pdf_template_id}/versions/{pdf_version_id}` | `email` / `templates:read` / `templates:write` | Pro+ | Full metadata & JSON payload for a published/active version of an attached PDF |
| 30 | POST | `/deliver` | `email` | Pro+ | Single high-priority async email delivery (`202`) |
| 31 | POST | `/deliver/batch` | `email` | Pro+ | Batch async email delivery (`202`) |

> Scope gate details: `POST /validate` accepts either `render` or `templates:read`; `POST /preview` needs `templates:read`; `GET /jobs/{id}` authenticates with either `render` or `email`, then requires the scope matching the job's `jobType` (`403 insufficient_scope` with that scope otherwise).

---

## 1–2. Workspace and overview

### 1. `GET /api/v1/workspace` — `workspace:read`

Purpose: integration handshake. Before reading, the server attempts a lazy quota-period rollover (failure is logged, not fatal).

Response `200`:

```json
{
  "workspace": {
    "id": "ws7kM2pQ9xR4",
    "name": "Northwood Logistics",
    "planCode": "pro",
    "billingCycle": "monthly",
    "subscriptionStatus": "active",
    "createdAt": "2026-09-01T08:00:00Z",
    "quota": {
      "pdfLimit": 100000,
      "pdfUsed": 1284,
      "pdfReserved": 0,
      "pdfRemaining": 98716,
      "emailLimit": 100000,
      "emailUsed": 962,
      "emailReserved": 0,
      "emailRemaining": 99038,
      "periodStart": "2026-12-01T00:00:00Z",
      "periodEnd": "2027-01-01T00:00:00Z"
    },
    "entitlements": {
      "allowEmailDelivery": true,
      "maxPdfTemplates": null,
      "maxBatchSize": 100,
      "rateLimitRpm": 45,
      "logRetentionDays": 30
    }
  },
  "apiKey": {
    "id": "K7mN2pQ9xR4",
    "keyPrefix": "ppk_gb23....35ah",
    "scopes": ["workspace:read", "templates:read", "render"],
    "expiresAt": null
  }
}
```

- `quota` is `null` when no current quota period row exists; `pdfRemaining`/`emailRemaining` = `max(limit - used - reserved, 0)`.
- `entitlements.maxPdfTemplates` is `10` on Free and `null` (unlimited) on Pro/Business. See [limits-and-plans.md](limits-and-plans.md).
- `apiKey.scopes` is the normalized array; `expiresAt: null` means never.
- Errors: `401` for missing/invalid/revoked/expired key; `404 not_found` if the workspace row is missing.

### 2. `GET /api/v1/overview` — `workspace:overview`

Query parameters:

| Param | Type | Default | Notes |
| --- | --- | --- | --- |
| `range` | string | `7d` | `24h \| 3d \| 7d \| 30d`; invalid → `400 invalid_template_params` |
| `tz` | string | `UTC` | IANA timezone (e.g. `Asia/Shanghai`); invalid → `400 invalid_template_params` |

Response `200`: same computation as the console overview (`compute_overview_data`) plus `templateCounts`. Top-level fields: `range`, `tz`, `trendGranularity`, `emailSupported`, `pdf {count, deltaPct, successRate, failedCount}`, `email {...}`, `pdfSources {api, agent, console}`, `emailSources {...}`, `trend[] {bucket, label, pdf, email}`, `topTemplates[] {templateId, name, pdfCount, linkedEmailCount, successRate}`, `recentAlerts[]`, `mailChannelSummary {configuredCount, enabledCount, circuitBrokenCount, healthy}`, `templateCounts {pdf {all, enabled, disabled, unlaunched, hasDraft}, email {...}}`.

- On Free: `emailSupported=false`; `email`, `emailSources`, `mailChannelSummary`, `topTemplates[].linkedEmailCount`, and `templateCounts.email` are `null`; `trend[].email` is `0`.
- Counts ignore soft-deleted templates. `enabled` = active version + enabled; `disabled` = active version + disabled; `unlaunched` = no active version; `hasDraft` = `draft_version_id IS NOT NULL`.

---

## 3–11. PDF templates, versions, preview, logs

### 3. `GET /api/v1/templates` — `templates:read`

| Query | Type | Default | Notes |
| --- | --- | --- | --- |
| `q` | string? | — | Case-insensitive `ILIKE %q%` over `name`/`description` (escapes `%`, `_`, `\`) |
| `category` | string? | — | `trade \| logistics \| finance \| general \| other`; `all`/empty = no filter; invalid → `400 invalid_template_params` |
| `status` | string | `enabled` | `all \| enabled \| disabled \| unlaunched \| has_draft`; invalid → `400 invalid_template_params` |
| `cursor` | string? | — | Opaque keyset cursor (base64url of last `templateId`); invalid → `400 invalid_template_params` |
| `limit` | int | `50` | Clamped `1..=100` |

Response `200`: `{ items: [...], nextCursor: string|null }`. Item fields:

```json
{
  "templateId": "K7mN2pQ9xR4",
  "name": "Commercial Invoice",
  "description": "Export invoice with line items",
  "category": "trade",
  "status": "enabled",
  "enabled": true,
  "activeVersionId": "V2xY5zA8bC3",
  "versionNumber": 2,
  "draftVersionId": "V3dRaFt7qW2",
  "varCount": 6,
  "paginationMode": "flow",
  "updatedAt": "2026-12-15T12:00:00Z",
  "variables": [
    { "key": "invoiceNo", "type": "string", "required": true, "defaultValue": null, "description": "Unique commercial invoice number", "constraints": { "maxLength": 64 } }
  ],
  "usage30d": { "pdfCount": 0, "successRate": null }
}
```

- List items do not include `layout_json`. `variables` come from `pdf_template_schemas.variables_json` (active version preferred, draft fallback, else `[]`); `usage30d` aggregates `metrics_entity_daily` for the last 30 calendar days.
- Order is `templateId ASC`; `nextCursor` is set only when another page exists. Workspaces are isolated; you cannot enumerate another workspace's templates.

### 4. `POST /api/v1/templates` — `templates:write`

Create an unlaunched PDF template with its initial draft (`201`). Body:

| Field | Type | Required | Constraints |
| --- | --- | --- | --- |
| `name` | string | yes | Trimmed, 1..=80 chars |
| `description` | string? | no | ≤ 500 chars |
| `category` | string? | no | `trade` (default) `\| logistics \| finance \| general \| other` |
| `sourceLibraryId` | string? | no | Clone an official library template; **mutually exclusive with `layout`** (`400 invalid_template_params`); missing library template → `404 not_found` |
| `locale` | string? | no | Official-library locale for clone mode (e.g. `zh-CN`, `en-US`) |
| `changelog` | string? | no | ≤ 500 chars; default: custom layout `通过 API 创建 PDF 草稿模板`, blank layout `新建空白 PDF 草稿模板` |
| `schemaVersion` | int? | no | Default `2` (Scene JSON v2) |
| `layout` | object? | no | `{unit, page, fonts, pages}`; with `variables`/`computed`/`sampleData` for direct authoring |
| `variables` | object? | no | Variable schema map (default `{}`) |
| `computed` | object? | no | Computed formulas or `null` |
| `sampleData` | object? | no | JSON object ≤ 512 KiB (default `{}`) |

Behaviour: if `sourceLibraryId` is given → clone; else if `layout` is given → direct authoring; else → **blank A4 v2 draft** (in blank mode, `variables`/`computed`/`sampleData` are ignored). The template is always `status:"unlaunched"`, `enabled:false`, `activeVersionId:null`, with one initial `draft` version. `created_by`/`updated_by` = `api_key:<keyId>`. Template quota is enforced (`403 template_quota_exceeded` with `maxPdfTemplates` on Free).

Response `201`:

```json
{
  "templateId": "K7mN2pQ9xR4",
  "name": "Agent Packing Slip",
  "description": "Draft authored by Open API",
  "category": "logistics",
  "status": "unlaunched",
  "enabled": false,
  "activeVersionId": null,
  "activeVersionNumber": null,
  "draftVersionId": "V3dRaFt7qW2",
  "sourceLibraryId": null,
  "varCount": 6,
  "paginationMode": "flow",
  "latestChangelog": "initial draft from api",
  "createdAt": "2026-12-15T12:00:00Z",
  "updatedAt": "2026-12-15T12:00:00Z"
}
```

### 5. `GET /api/v1/templates/{id}` — `templates:read`

Returns full metadata, schema, metrics, and references. Works for enabled, disabled, unlaunched, and draft templates (never `template_disabled`). Schema resolution: active version → draft version → empty (`variables: []`, `inputSchema: {}`, `schemaHash: null`).

Response `200` fields: `templateId`, `name`, `description`, `category`, `status` (`enabled|disabled|unlaunched`), `enabled`, `activeVersionId`, `versionNumber`, `draftVersionId`, `sourceLibraryId`, `varCount`, `paginationMode`, `latestChangelog`, `createdBy`/`updatedBy` (`{id,name}` for console users; `{type:"api_key", id:"api_key:<keyId>", name:"api_key:<keyId>"}` for API-key writes), `createdAt`, `schemaHash`, `schemaVersionId`, `updatedAt`, `variables[]` (flat descriptors: `key`, `type`, `required`, `defaultValue`, `description`, plus optional `label`, `constraints`, `itemType`, `itemFields`; `constraints` is omitted when the variable has none), `inputSchema` (closed JSON Schema Draft 2020-12, `additionalProperties:false`), `computedSummary {row, root}`, `metrics30d {pdfCount, pdfDeltaPct, successRate, failedCount}`, `referencedByEmailTemplates [{id, name, enabled}]`.

- `metrics30d.pdfDeltaPct` compares the current 30 days with the previous 30; `successRate` is `null` with no requests.
- Not found / cross-workspace → `404 not_found`.

### 6. `GET /api/v1/templates/{id}/logs` — `logs:read`

Query: `status` (`succeeded|failed|processing`), `channel` (`pdf|email`), `source` (`api|agent|console`), `limit` (default `20`, clamped `1..=100`). Invalid filter → `400 invalid_template_params`.

Response `200`: `{ templateId, retentionDays, limit, maxLimit: 100, items: [...] }`. Each item: `id`, `requestId`, `jobId`, `channel`, `source`, `status`, `templateVersionId`, `apiKeyPrefix`, `recordCount`, `validateMs`, `renderMs`, `pdfBytes`, `httpStatus`, `errorCode`, `billedPdf`, `billedEmail`, `isBilled` (`billedPdf > 0 || billedEmail > 0`), `createdAt`. Only rows whose `pdf_template_ids` contains this template, ordered `createdAt DESC`, clipped to plan retention days. Missing/cross-workspace template → `404 not_found`.

### 7. `GET /api/v1/templates/{id}/versions` — `templates:read`

Hard-capped at the latest **25** versions, no pagination cursor. Order: `draft` first, then `versionNumber DESC`, then `createdAt DESC`. Also returns `hasDraft` and `templateId`.

Response `200`:

```json
{
  "templateId": "K7mN2pQ9xR4",
  "hasDraft": true,
  "limit": 25,
  "items": [
    {
      "id": "V3dRaFt7qW2",
      "versionNumber": null,
      "status": "draft",
      "sourceVersionId": "V2xY5zA8bC3",
      "sourceVersionNumber": 2,
      "kind": "scene",
      "pageFormat": "a4_portrait",
      "paginationMode": "flow",
      "varCount": 6,
      "schemaHash": "3f91c8a2...",
      "changelog": "v2 draft via api",
      "updatedBy": { "type": "api_key", "id": "api_key:K7mN2pQ9xR4", "name": "api_key:K7mN2pQ9xR4" },
      "publishedBy": null,
      "publishedAt": null,
      "createdAt": "2026-12-15T12:00:00Z",
      "updatedAt": "2026-12-15T12:00:00Z"
    }
  ]
}
```

Version statuses: `draft` (no version number, the only writable state), `active` (current published version), `published` (immutable older versions). `kind` is `scene`; `pageFormat` e.g. `a4_portrait`; `paginationMode` `fixed|flow|hybrid`.

### 8. `POST /api/v1/templates/{id}/versions` — `templates:write`

Create a new draft version (`201`). Body may be `{}`; two modes:

- **Direct mode** (`layout` present): `layout` (+ optional `variables`, `computed`, `sampleData`, `schemaVersion`, `changelog`). If `sourceVersionId` is supplied, it is still validated (must exist, not a draft) and recorded as lineage; if omitted it defaults to the active version. Empty `layout: {}` is still direct mode.
- **Clone mode** (no `layout`): `sourceVersionId` (defaults to current active version) is copied. Source must belong to the template and must not be a `draft`.

Rules and errors: existing draft → `409 draft_already_exists` (DB unique index also enforces one draft); source missing → `404 not_found`; clone with no `layout` and no source/active version → `400 invalid_template_params`; source is a draft → `409 draft_already_exists`.

Response `201` (direct mode includes `warnings`; clone mode has no `warnings`):

```json
{
  "templateId": "K7mN2pQ9xR4",
  "versionId": "V3dRaFt7qW2",
  "status": "draft",
  "sourceVersionId": "V2xY5zA8bC3",
  "sourceVersionNumber": 2,
  "pageFormat": "a4_portrait",
  "paginationMode": "flow",
  "schemaHash": "3f91c8a2...",
  "varCount": 6,
  "changelog": "v2 draft via api",
  "warnings": [],
  "createdAt": "2026-12-15T12:00:00Z"
}
```

Default `changelog` when omitted: `基于 v{n} 创建草稿` (or `创建草稿` if there is no source version number).

### 9. `GET /api/v1/templates/{id}/versions/{version_id}` — `templates:read`

Returns full version content:

```json
{
  "id": "V3dRaFt7qW2",
  "templateId": "K7mN2pQ9xR4",
  "versionNumber": null,
  "status": "draft",
  "sourceVersionId": "V2xY5zA8bC3",
  "sourceVersionNumber": 2,
  "kind": "scene",
  "schemaVersion": 2,
  "pageFormat": "a4_portrait",
  "paginationMode": "flow",
  "layout": { "unit": "mm", "page": { "width": 210, "height": 297 }, "fonts": { "default": ["Noto Sans CJK SC"] }, "pages": [] },
  "variables": {},
  "computed": {},
  "inputSchema": {},
  "sampleData": {},
  "referencedAssets": [],
  "schemaHash": "3f91c8a2...",
  "varCount": 6,
  "changelog": "v2 draft via api",
  "updatedAt": "2026-12-15T12:00:00Z",
  "publishedAt": null
}
```

`layout` holds `{unit, page, fonts, pages}`; `variables`/`computed` are siblings. Missing template/version or cross-workspace → `404 not_found`.

### 10. `PUT /api/v1/templates/{id}/versions/{version_id}` — `templates:write`

Save a **draft** version (full replacement; same structure as console `W02-E`). Body:

| Field | Type | Required | Semantics |
| --- | --- | --- | --- |
| `layout` | object | **yes** | Complete replacement layout |
| `variables` | object | **yes** | Complete replacement variable map; `{}` clears |
| `schemaVersion` | int? | no | Defaults to **2**; re-send existing value if not 2 |
| `computed` | object? \| null | no | **Replacement**: omitted or `null` **clears** computed formulas; re-send existing value to preserve |
| `sampleData` | object? | no | Omitted → **preserved** |
| `changelog` | string? | no | Omitted → **preserved** |

Only `status = "draft"` versions are writable: otherwise `409 template_version_not_draft`. Missing template/version → `404 not_found`. Updates `updated_by = api_key:<keyId>` and invalidates template/version caches.

Response `200`: `{ versionId, templateId, status: "draft", pageFormat, paginationMode, schemaHash, varCount, changelog, warnings, updatedAt }`.

### 11. `POST /api/v1/templates/{id}/versions/{version_id}/preview` — `templates:read`

Body (may be `{}`):

| Field | Type | Notes |
| --- | --- | --- |
| `format` | string? | Omitted or `"svg"` only; any other value (e.g. `"pdf"`) → `400 invalid_template_params` |
| `data` | object? | Single JSON object; omitted uses version `sampleData`, then generated sample; array/scalar → `400 invalid_template_params` |
| `override` | — | **Forbidden**; any inline schema override → `400 invalid_template_params` |

Pure-CPU SVG preview; **0 PDF quota**; limited to **30 runs/hour/workspace** (`429 preview_rate_limit_exceeded`); writes an audit log (source + `apiKeyPrefix`); does not require the template to be enabled/published (works on drafts). Not a substitute for `POST /render`.

Response `200`: `{ requestId, versionId, pages: [{page, svg, widthPt, heightPt}], totalPages, truncated, warnings, renderMs }`. Pages are truncated at 30 (`truncated: true`).

### 11a. `POST /api/v1/templates/assets/upload-token` — `templates:write`

Step 1 of 2 for uploading a persistent workspace template asset (`asset:<sha256>`). Shares the R2 `tmp/assets/` two-step pipeline with the console, with a domain-separated API AAD (`pdfpost_template_asset_upload_api_v1`) bound to `(workspace_id, api_key:<keyId>)`. No plan gate (Free allowed). Rate limit: workspace RPM + **30 requests/min/workspace** (`429 rate_limit_exceeded` with `retryAfterSecs`).

Body:

```json
{
  "contentType": "image/webp",
  "contentLength": 12480
}
```

Allowed MIME types and size caps: static `image/webp` and sanitized `image/svg+xml`, **unified `1..=5242880` B (5 MiB)**. Over cap → `413 asset_too_large`; invalid MIME (incl. PNG/JPEG/GIF) or 0 bytes → `400 asset_invalid_format`; R2 unconfigured → `503 asset_storage_not_configured`.

Response `200`:

```json
{
  "uploadUrl": "https://<r2-presigned-put>",
  "method": "PUT",
  "requiredHeaders": {
    "content-type": "image/webp",
    "content-length": "12480"
  },
  "uploadToken": "<opaque-aead-token>",
  "stagingKey": "tmp/assets/ws7kM2pQ9xR4/abc12345678.webp",
  "maxBytes": 5242880,
  "expiresInSecs": 120,
  "expiresAt": "2026-12-22T11:12:00Z"
}
```

### 11b. `POST /api/v1/templates/assets/confirm` — `templates:write`

Step 2 of 2. After `PUT <uploadUrl>` with the exact `requiredHeaders`, call this endpoint with `{ "uploadToken": "..." }`. Server verifies token AAD/expiry/ownership (`workspace_id` + `api_key:<keyId>`), exact byte length, magic bytes, pixel dimensions (≤ 40 MP incl. WebP), and SVG safety, conditionally copies (`ETag`) to `assets/{ws}/{sha256}.{ext}`, deletes the staging object, and upserts `pdf_template_assets` (`created_by = api_key:<keyId>`, deduplicated per workspace).

Response `200` (console-only `previewUrl` is **omitted** on `/api/v1`):

```json
{
  "assetRef": "asset:3f91c8a290b7d1e4f5a6c7b8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8",
  "sha256": "3f91c8a290b7d1e4f5a6c7b8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8",
  "mimeType": "image/webp",
  "byteSize": 12480,
  "width": 640,
  "height": 240,
  "deduplicated": false
}
```

Errors: `400 asset_invalid_format`, `400 asset_upload_token_invalid` (expired, tampered, wrong channel, or wrong key/workspace), `400 asset_upload_not_found`, `413 asset_too_large`, `503 asset_storage_not_configured`. Asset deletion (`DELETE /api/templates/assets/{sha256}`) and binary preview proxy (`GET /api/templates/assets/{sha256}`) remain console-only.

---

## 12. Data plane: validate, batch-token, render, batch, jobs

### 12. `POST /api/v1/validate` — `render` **or** `templates:read`

Zero-charge dry run: template enabled + published version gate, closed-schema validation, computed formulas, bindings, temp-image manifest check, workspace asset ownership, remote image count. Consumes **0 quota**, writes **no audit log**, does not fetch remote images or render.

Body:

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `templateId` | string | yes | Must be enabled with an active version; otherwise `400 template_disabled` |
| `versionId` | string? | no | Defaults to active version; must be active/published (draft → `400 template_version_not_published`); unknown → `404 not_found` |
| `data` | object \| object[] | yes | One object or a **non-empty** array of objects; array size ≤ `max_batch_size` (`400 batch_limit_exceeded`); empty/non-object → `400 invalid_render_params` |
| `strict` | boolean? | no | Default `false`; `true` rejects unknown fields (reported in `unknownFields` otherwise) |
| `batchToken` | string? | no | Required when `data` references `tmp:` images; manifest must include those temp keys |

Response `200`:

```json
{
  "valid": true,
  "requestId": "01936a8b-7c4d-7e2f-8a1b-3c4d5e6f7a8b",
  "templateId": "K7mN2pQ9xR4",
  "versionId": "V2xY5zA8bC3",
  "recordCount": 1,
  "remoteImages": 0,
  "tempAssets": 0,
  "unknownFields": [],
  "billed": false
}
```

Validation failure: `422 schema_validation_failed` with `fields[]` (`{path, code, error}`; codes such as `required`, `type_mismatch`, `max_length`, `invalid_enum`, `out_of_range`, `invalid_color`, `invalid_image_ref`, `array_too_short`, `array_too_long`, `remote_image_disabled`); template definition failure: `422 template_schema_invalid` with `errors[]` (`{path, code, message}`). Neither charges quota.

Request example:

```bash
curl -sS -X POST "$API_BASE/validate" \
  -H "Authorization: Bearer $PDFPOST_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"templateId":"K7mN2pQ9xR4","data":{"invoiceNo":"CI-2026-0812","items":[{"desc":"Industrial Sensor","qty":10,"unitPrice":45.5}]},"strict":false}'
```

### 13. `POST /api/v1/render/batch-token` — `render`

Create temporary upload slots for dynamic WebP/SVG images (for use in `data` via `batchToken` + `tmp:{batchId}/{fileId}.{webp|svg}`). R2 must be configured (`503 asset_storage_not_configured`); per-workspace limiter **60 requests/min** (`429 rate_limit_exceeded` with `retryAfterSecs`); workspace RPM also applies. AAD binds the token to the API channel (`pdfpost_render_batch_upload_api_v1`).

Body:

```json
{
  "existingBatchToken": null,
  "files": [
    { "clientRef": "photo-1", "contentType": "image/webp", "contentLength": 48120 }
  ]
}
```

| Field | Type | Constraints |
| --- | --- | --- |
| `existingBatchToken` | string? | Optional previous token to append slots to the same batch (1..=8192 chars; must belong to this workspace/api channel and be unexpired) |
| `files` | array | 1..=200 entries total per batch (WebP only on the API; CSV is console-only) |
| `files[].clientRef` | string | 1..=120 chars (caller reference mapped back in `slots[]`) |
| `files[].contentType` | string | Must be exactly `image/webp` (or `image/webp; ...`; anything else, including `text/csv`, → `400 invalid_render_params`) |
| `files[].contentLength` | int | `1..=5242880` (5 MiB); larger → `413 temp_asset_too_large` (message includes 5242880); 0 → `400 invalid_render_params` |

Response `200`:

```json
{
  "batchId": "B7kL2mN9pQ4",
  "batchToken": "v1.<opaque>",
  "slots": [
    {
      "clientRef": "photo-1",
      "fileId": "F3xY8zA1bC2",
      "kind": "webp",
      "key": "tmp:B7kL2mN9pQ4/F3xY8zA1bC2.webp",
      "uploadUrl": "https://<r2-endpoint>/tmp/render/ws7kM2pQ9xR4/B7kL2mN9pQ4/F3xY8zA1bC2.webp?X-Amz-Algorithm=...&X-Amz-Signature=...",
      "method": "PUT",
      "requiredHeaders": { "Content-Type": "image/webp" }
    }
  ],
  "putExpiresInSecs": 120,
  "tokenExpiresInSecs": 900,
  "maxImageBytes": 5242880
}
```

- Upload to each `uploadUrl` with the exact `requiredHeaders` (`Content-Type: image/webp` or `image/svg+xml`). The presigned URL signs `content-length` too, so the request body length **must equal** the declared `contentLength`; a mismatch fails the PUT (or later origin verification / ETag check).
- Upload slots expire in **120 s**; `batchToken` expires in **900 s**. Then pass `batchToken` in `render` / `validate` / `render/batch` and reference images as `tmp:{batchId}/{fileId}.{webp|svg}` in `data` (must be listed in the token manifest). `deliver` / `deliver/batch` do **not** accept `batchToken`, and email attachment renders cannot resolve `tmp:` (see [email attachments](../../pdfpost-email-templates/references/template-json.md)); keep images in attached PDF templates as static `asset:`/`builtin:` elements or defaults.
- Dynamic image references in `data` must be `tmp:`; `asset:`/`https://`/`data:` values in dynamic data are rejected (`400 temp_asset_protocol_forbidden`). Template-owned assets are unaffected.
- Temp files are verified (static WebP: RIFF length, non-animated, ≤ 40 MP; or sanitized SVG: XML safety checks) and deleted after the request/job.

### 14. `POST /api/v1/render` — `render` (synchronous single render)

Body: **strictly one JSON object** (`data`). Arrays → `400 invalid_render_params`; inline `typst`/`scene` keys → `400 typst_inline_forbidden`.

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `templateId` | string | yes | Must be enabled with an active version (`400 template_disabled` otherwise) |
| `data` | object | yes | Must match the template's closed `inputSchema` |
| `versionId` | string? | no | Defaults to active version; must be active/published (draft → `400 template_version_not_published`); unknown → `404 not_found` |
| `batchToken` | string? | no | Required when `data` references `tmp:` images |
| `filename` | string? | no | Output filename; sanitized and capped at 120 chars incl. `.pdf` (extension normalized to `.pdf`); MCP accepts ≤ 160 chars |
| `output` | string? | no | `"stream"` (default) or `"artifact"`; anything else → `400 invalid_render_params`. `outputMode` is not a supported field — use `output` |
| `idempotencyKey` (header) | string? | no | `Idempotency-Key` header, 1..=128 chars, 24 h replay |

Output mode `stream` (`200 application/pdf`):

- Headers: `Content-Type: application/pdf`, `Content-Disposition: attachment; filename="<name>.pdf"`, `X-Request-Id`, `X-Template-Version-Id`, `X-Render-Ms`, `X-Page-Count`, `X-Pdf-Bytes`, `X-Billed-Pdf` (`0` on replay), `X-Idempotent-Replay: true` (replay only), `X-RateLimit-*`, `Cache-Control: no-store, private`.
- Body: raw PDF bytes. Page limit ≤ **50** (`400 page_limit_exceeded`).
- Quota: 1 PDF on success; failures release the reservation; replay charges 0.

Output mode `artifact` (`200 application/json`):

```json
{
  "requestId": "01936a8b-7c4d-7e2f-8a1b-3c4d5e6f7a8b",
  "templateId": "K7mN2pQ9xR4",
  "templateVersionId": "V2xY5zA8bC3",
  "downloadFilename": "CI-2026-0812.pdf",
  "artifactBytes": 44210,
  "pageCount": 2,
  "renderMs": 38,
  "billedPdf": 1,
  "idempotentReplay": false,
  "downloadUrl": "https://<r2-endpoint>/artifacts/temp/ws7kM2pQ9xR4/render-01936a8b-...pdf?X-Amz-Signature=...",
  "downloadUrlExpiresInSecs": 900,
  "artifactExpiresAt": "2027-02-25T02:30:00Z",
  "artifactExpired": false
}
```

- R2 object key `artifacts/temp/{workspace_id}/render-{request_id}.pdf`, TTL **24 h**; `downloadUrl` is a presigned GET valid **900 s** (no API key needed). Headers preserve telemetry (`X-Template-Version-Id`, `X-Render-Ms`, `X-Page-Count`, `X-Pdf-Bytes`, `X-Billed-Pdf`, `X-Idempotent-Replay`, `X-Request-Id`, `X-RateLimit-*`) but **no** `Content-Disposition`/`application/pdf`.
- R2 not configured → `503 asset_storage_not_configured` (checked before validation); upload/presign failure → `503 artifact_write_failed` with `billed: false` (reservation released). No half-baked URL.
- Idempotent replay within 24 h returns `billedPdf: 0`, `idempotentReplay: true`, a **fresh** 15-minute URL, and re-renders deterministically if the R2 object is gone. `output` is part of the hash for `artifact`; switching `stream` ↔ `artifact` with the same key → `409 idempotency_key_payload_mismatch`.

Stream example:

```bash
curl -sS -X POST "$API_BASE/render" \
  -H "Authorization: Bearer $PDFPOST_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Accept: application/pdf" \
  -H "Idempotency-Key: invoice-CI-2026-0812" \
  -d '{"templateId":"K7mN2pQ9xR4","data":{"invoiceNo":"CI-2026-0812","items":[{"desc":"Industrial Sensor","qty":10,"unitPrice":45.5}]},"filename":"CI-2026-0812","output":"stream"}' \
  -D headers.txt -o CI-2026-0812.pdf
```

Artifact example: same body with `"output":"artifact"`; parse `.downloadUrl` (and fetch within 15 minutes).

### 15. `POST /api/v1/render/batch` — `render` (asynchronous ZIP)

Body:

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `templateId` | string | yes | Enabled + active version |
| `data` | object[] | yes | Non-empty array of objects; `1..=max_batch_size` (Free 10 / Pro 100 / Business 200); empty/non-object → `400 invalid_render_params`; over → `400 batch_limit_exceeded` (`maxBatchSize`) |
| `versionId` | string? | no | Defaults to active; draft → `400 template_version_not_published` |
| `batchToken` | string? | no | Required when records reference `tmp:` images |
| `filename` | string? | no | Output ZIP name; sanitized, ≤ 120 chars incl. `.zip`; MCP accepts ≤ 200 chars |
| `filenameRule` | string? | no | Per-PDF filename rule, 1..=240 chars, valid bind expression (e.g. `CI-{{invoiceNo}}.pdf`); entry stem sanitized and capped at 76 chars; duplicates disambiguated |
| `idempotencyKey` (header) | string? | no | `Idempotency-Key`, 24 h replay; replays the original `202` with `X-Idempotent-Replay: true` |

Constraints: body documented ≤ **32 MiB**, but the **effective API limit is currently ~2 MiB** (default JSON body limit; larger bodies → HTTP `413`, MCP `http_413`) — split large batches; up to **100 pages per item**; output is always one `.zip`; R2 must be configured (`503 asset_storage_not_configured`); each item is rendered/charged independently (successes billed, failures not). Inline `typst`/`scene` rejected.

Response `202`:

```json
{
  "jobId": "J9kL4mN7pQ2",
  "requestId": "01936a8b-7c4d-7e2f-8a1b-3c4d5e6f7a8b",
  "status": "queued",
  "inputFormat": "json",
  "outputFormat": "zip",
  "total": 200,
  "statusUrl": "/api/v1/jobs/J9kL4mN7pQ2",
  "templateId": "K7mN2pQ9xR4",
  "versionId": "V2xY5zA8bC3"
}
```

Notes: `versionId` in the response is the resolved version id (always present). Poll `GET /jobs/{jobId}`. Quota is reserved for all items at submission and settled as items succeed (`billed.pdf` = successful count).

### 16. `GET /api/v1/jobs/{job_id}` — scope by `jobType`

- Auth: accepts either `render` or `email`; then requires `render` for `batch_render` and `email` for `single_deliver`/`batch_deliver`; mismatch → `403 insufficient_scope` with `requiredScope`. A job from another workspace / unknown → `404 not_found`.
- Delivery job creation is Pro+ gated; the job-read handler itself does not re-check `allowEmailDelivery` (it enforces the matching scope).
- Statuses: `queued | processing | assembling | succeeded | partial_failed | failed`.

Response `200` fields (common): `jobId`, `requestId`, `jobType` (`batch_render|single_deliver|batch_deliver`), `inputFormat`, `sourceFilename`, `outputFormat` (`zip` for batch render, `email` for deliveries), `status`, `total`, `completed`, `failed`, `progressPct`, `templateId`, `versionId` (resolved template/email version id), `templateName`, `emailTemplateId`*, `emailTemplateName`* (*delivery only), `deliverySummary`* (`{queued, sending, delivered, bounced, complained, failed}`), `messageId`*/`channelId`*/`routingMatchedBy`* (single delivery terminal success), `filenameRule`, `downloadFilename`, `artifactBytes`, `downloadUrl`, `downloadUrlExpiresInSecs`, `artifactExpiresAt`, `artifactExpired`, `billed {pdf, email}`, `totalErrors`, `errors[]` (`{index, sourceRow?, errorCode, message}`; at most 100 items; `totalErrors` is the real count), `startedAt`, `finishedAt`, `createdAt`, `updatedAt`. Fields marked `*` are omitted when null; others may be `null`.

- `downloadUrl` is populated only for `batch_render` jobs in `succeeded`/`partial_failed` whose ZIP is not expired and when R2 is configured; each poll mints a fresh **15-minute** presigned URL (`downloadUrlExpiresInSecs: 900`, `application/zip`). The ZIP object lives **24 h**; after expiry: `downloadUrl: null`, `artifactExpired: true` (HTTP 200, not an error).
- Delivery jobs have no download URL; `downloadUrl` is `null`, and `downloadFilename`/`artifactBytes` are not meaningful for them (the API may still return a fallback `batch-<jobId>.zip` name — ignore it). `billed {pdf: rendered attachments count, email: sent count}` and `deliverySummary` reflect webhook-updated delivery outcomes. A hard bounce after `250 OK` does not refund quota.

Example job (batch render):

```json
{
  "jobId": "J9kL4mN7pQ2",
  "requestId": "01936a8b-7c4d-7e2f-8a1b-3c4d5e6f7a8b",
  "jobType": "batch_render",
  "inputFormat": "json",
  "sourceFilename": null,
  "outputFormat": "zip",
  "status": "partial_failed",
  "total": 200,
  "completed": 199,
  "failed": 1,
  "progressPct": 100,
  "templateId": "K7mN2pQ9xR4",
  "versionId": "V2xY5zA8bC3",
  "templateName": "Commercial Invoice",
  "filenameRule": "CI-{{invoiceNo}}.pdf",
  "downloadFilename": "commercial-invoice-batch.zip",
  "artifactBytes": 8421056,
  "downloadUrl": "https://<r2-endpoint>/artifacts/temp/ws7kM2pQ9xR4/batch-J9kL4mN7pQ2.zip?X-Amz-Signature=...",
  "downloadUrlExpiresInSecs": 900,
  "artifactExpiresAt": "2026-12-16T10:28:19Z",
  "artifactExpired": false,
  "billed": { "pdf": 199, "email": 0 },
  "totalErrors": 1,
  "errors": [
    { "index": 134, "errorCode": "temp_asset_etag_mismatch", "message": "Temporary WebP object ETag mismatch (412)" }
  ],
  "startedAt": "2026-12-15T10:28:20Z",
  "finishedAt": "2026-12-15T10:28:35Z",
  "createdAt": "2026-12-15T10:28:19Z",
  "updatedAt": "2026-12-15T10:28:35Z"
}
```

---

## 17–24. Email templates (Pro+)

All email endpoints return `403 plan_email_not_supported` on Free (with `upgradeUrl`), and require the listed scope. `GET /email-templates/{id}/logs` needs `logs:read`; the rest need `templates:read` (reads) or `templates:write` (writes).

### 17. `GET /api/v1/email-templates` — `templates:read`

Query: `q` (ILIKE name/description), `status` (`all|enabled|disabled|unlaunched|has_draft`, default `enabled`), `cursor` (opaque keyset over `emailTemplateId`), `limit` (default `20`, clamped `1..=100`). Invalid status/cursor → `400 invalid_template_params`.

Response `200`: `{ items, nextCursor }`. Item fields: `emailTemplateId`, `name`, `description`, `status`, `enabled`, `activeVersionId`, `activeVersionNum`, `draftVersionId`, `attachmentCount`, `schemaHash`, `attachments[]`, `variables[]` (email-only), `usage30d {emailCount, deliveryRate}`, `updatedAt`. No active version → variables/attachments fall back to the draft.

- `usage30d.emailCount` = last-30-day `req_total`; `deliveryRate` prefers `delivered / (delivered + bounced)`, else `succeeded / total`.

### 18. `POST /api/v1/email-templates` — `templates:write`

Body:

| Field | Type | Required | Constraints |
| --- | --- | --- | --- |
| `name` | string | yes | 1..=80 chars after trim |
| `description` | string? | no | ≤ 500 chars, default `""` |
| `mailBindingType` | string? | no | Omit, `"rule"`, or `"channel"`. Required when passing a routing rule or channel id; the other id must be null. Referenced rule/channel must exist in the workspace |
| `mailRoutingRuleId` | string? | no | Required when `mailBindingType="rule"` |
| `mailChannelId` | string? | no | Required when `mailBindingType="channel"` |
| `subject` | string? | no | ≤ 500 chars; forbids `\r`, `\n`, `\0`; default `""`; interpolation validated |
| `bodyFormat` | string? | no | `html` (default) `\| text \| markdown` |
| `bodyContent` | string? | no | ≤ 512 KiB bytes; default `""`; interpolation validated |
| `variables` | object? | no | Email-owned variable schema map; default `{}`; types `string\|number\|boolean\|date\|enum` |
| `attachments` | array? | no | ≤ 10 slots; default `[]`; each `{pdfTemplateId, pdfVersionId?, filenameRule}` (duplicate `pdfTemplateId` allowed by slot order); PDFs must be enabled + active version |
| `sampleData` | object? | no | Email-only JSON object ≤ 512 KiB; default `{}` |
| `changelog` | string? | no | ≤ 500 chars; default `初始草稿` |

Creates `status:"unlaunched"`, `enabled:false`, one initial `draft`. Validates plan, routing binding, attachments (published PDF templates, version pins), email schema, and template interpolation.

Response `201`: `{ emailTemplateId, name, description, status: "unlaunched", enabled: false, activeVersionId: null, activeVersionNumber: null, draftVersionId, varCount, attachmentCount, schemaHash, mailBindingType, mailChannelId, mailRoutingRuleId, latestChangelog, createdAt, updatedAt }`. `created_by`/`updated_by` = `api_key:<keyId>`.

### 19. `GET /api/v1/email-templates/{id}` — `templates:read`

Query: `versionId?` (must belong to this template; else `404`). Target version resolution: `versionId` → active → draft. Returns `emailTemplateId`, metadata, masked `routing` (`null` / `channel` / `rule` summary), `metrics30d {emailCount, emailDeltaPct, deliveryRate, failedCount, pdfCount}`, email-only `inputSchema`, `attachments` (with per-slot PDF schemas), email `variables`, `versionId`, `versionNumber`, `schemaHash`, `templateStatus`, `status` (target version's status or template status), `enabled`, `activeVersionId`, `draftVersionId`, `attachmentCount`, `latestChangelog`, `createdBy`/`updatedBy`, timestamps. Works for unlaunched/disabled templates (no `template_disabled`).

`attachments[]` entries: `{slotIndex, pdfTemplateId, pdfTemplateName, pdfTemplateEnabled, pdfVersionId, pdfVersionNum, bindingMode, pinnedPdfVersionId, pdfActiveVersionId, pdfActiveVersionNumber, filenameRule, variables, inputSchema, sampleData}`. Top-level `inputSchema` is closed (`additionalProperties: false`) for email-owned variables only; each attachment slot exposes its own PDF `inputSchema`, `variables`, and `sampleData`.

### 20. `GET /api/v1/email-templates/{id}/logs` — `logs:read`

Query: `status` (`succeeded|failed|processing`), `source` (`api|agent|console`), `limit` (default `20`, clamped `1..=100`). No `channel` filter. Response: `{ emailTemplateId, retentionDays, limit, maxLimit: 100, items }`. Item fields: `id`, `requestId`, `jobId`, `channel`, `source`, `status`, `emailVersionId`, `mailChannelId`, `routingMatchedBy`, `recipientEmail` (**masked**: `a***@example.com`; non-email → `***`), `providerMessageId`, `apiKeyPrefix`, `recordCount`, `validateMs`, `renderMs`, `deliverMs`, `pdfBytes`, `httpStatus`, `errorCode`, `billedPdf`, `billedEmail`, `isBilled`, `createdAt`. Clipped to plan retention; `404` if missing/cross-workspace.

### 21. `GET /api/v1/email-templates/{id}/versions` — `templates:read`

Hard-capped at **25** latest versions, no cursor; ordering same as PDF (draft first, version desc, created desc). Response: `{ emailTemplateId, hasDraft, limit: 25, items }`. Item: `id`, `versionNumber`, `status`, `sourceVersionId`, `sourceVersionNumber`, `schemaHash`, `varCount`, `attachmentCount`, `changelog`, `updatedBy`, `publishedBy`, `publishedAt`, `createdAt`, `updatedAt`.

### 22. `POST /api/v1/email-templates/{id}/versions` — `templates:write`

Body may be `{}`. **Direct mode** if any of `subject`, `bodyFormat`, `bodyContent`, `variables`, `attachments` is present (even as empty); otherwise **clone mode** using `sourceVersionId` (defaults to active version). Only `sampleData`/`changelog` → clone mode.

- Clone mode copies body, variables, attachments, sampleData; source must not be a draft (`409 draft_already_exists`); response includes `droppedAttachments` for attachments dropped because their PDF is no longer eligible, and has no `warnings`.
- Existing draft or source is a draft → `409 draft_already_exists`. Missing source → `404 not_found`. No content fields and no source/active version → `400 invalid_template_params`.
- Direct mode validates interpolation, email variables, attachments, and PDF availability/pins.

Response `201` (direct): `{ emailTemplateId, versionId, draftVersionId, status: "draft", sourceVersionId, sourceVersionNumber, schemaHash, varCount, attachmentCount, changelog, createdAt }`; clone mode adds `droppedAttachments`.

### 23. `GET /api/v1/email-templates/{id}/versions/{version_id}` — `templates:read`

Response `200`: `{ id, emailTemplateId, versionNumber, status, sourceVersionId, sourceVersionNumber, subject, bodyFormat, bodyContent, variables, inputSchema, variableTypes, attachments, sampleData, schemaHash, changelog, updatedAt, publishedAt }`. `variables`, `inputSchema`, `variableTypes`, and `sampleData` are email-owned only; `attachments[]` are the full slot DTOs (`slotIndex`, `pdfTemplateId`, `pdfTemplateName`, `pdfTemplateEnabled`, `pdfVersionId`, `bindingMode`, `resolvedPdfVersionId`, `resolvedPdfVersionNumber`, `pdfActiveVersionId`, `pdfActiveVersionNumber`, `filenameRule`, `inputSchema`, `variableTypes`, `sampleData`, `variables`). Missing template/version or cross-workspace → `404 not_found`.

### 24. `PUT /api/v1/email-templates/{id}/versions/{version_id}` — `templates:write`

Full replacement of a **draft** email version (same structure as console `W08-E`). Body:

| Field | Type | Required | Semantics |
| --- | --- | --- | --- |
| `subject` | string | **yes** | ≤ 500; no `\r`/`\n`/`\0`; interpolation validated |
| `bodyFormat` | string | **yes** | `html \| text \| markdown` |
| `bodyContent` | string | **yes** | ≤ 512 KiB; interpolation validated |
| `variables` | object | **yes** | Complete email-owned variable map; `{}` clears |
| `attachments` | array? | no | Omitted → `[]` (**clears**); pass existing slots to preserve |
| `sampleData` | object? | no | Omitted → `{}` (**clears**); pass existing sampleData to preserve |
| `changelog` | string? | no | Omitted → `""` (**clears**); pass existing changelog to preserve |

Only `draft` versions are writable → otherwise `409 template_version_not_draft`; missing → `404 not_found`; invalid params/schema → `400 invalid_template_params` or `400 attachment_pdf_not_published`. Response `200`: `{ emailTemplateId, versionId, schemaHash, varCount, attachmentCount, changelog, updatedAt }`.

### 25–27. Email template attachment inspection (`email` / `templates:read` / `templates:write`, Pro+)

Relationship-scoped read-only endpoints allowing least-privilege keys (including `email`-only and `templates:write`-only keys) to inspect PDF templates attached to an email template version without granting workspace-wide PDF read access.

Shared rules for all 3 endpoints:
- Optional query `?versionId=<email_version_id>` resolves `versionId` → `activeVersionId` → `draftVersionId`.
- **Email draft guard**: keys with only `email` scope (no `templates:read` or `templates:write`) can inspect `active`/`published` email versions only; targeting an email `draft` version returns `403 insufficient_scope` (`requiredScope: "templates:read or templates:write"`).
- **Strict attachment isolation**: `{pdf_template_id}` must appear in at least one slot of the resolved email template version, otherwise `404 not_found`.
- **Published-only PDF versions**: PDF `draft` versions are never exposed (omitted from `versions[]` and `latestChangelog`, no `draftVersionId`, and `404 not_found` on the version detail endpoint).

#### 25. `GET /api/v1/email-templates/{id}/attachments`

Returns `{ emailTemplateId, emailTemplateName, templateStatus, emailVersionId, emailVersionNumber, emailVersionStatus, attachmentCount, items[] }` in `slotIndex` order (duplicate `pdfTemplateId` slots preserved). Each item includes `slotIndex`, `pdfTemplateId`, `pdfTemplateName`, `pdfTemplateDescription`, `pdfTemplateCategory`, `pdfTemplateStatus` (`enabled|disabled|unlaunched|deleted`), `pdfTemplateEnabled`, `bindingMode` (`latest|pinned`), `pinnedPdfVersionId`, `resolvedPdfVersionId`, `resolvedPdfVersionNumber`, `resolvedPdfVersionStatus`, `pdfActiveVersionId`, `pdfActiveVersionNumber`, `hasNewerActiveVersion`, `deliverable`, `filenameRule`, `schemaHash`, `varCount`, `pageFormat`, `paginationMode`, `variables`, `inputSchema`, `variableTypes`, `sampleData`, and `updatedAt`.

#### 26. `GET /api/v1/email-templates/{id}/attachments/{pdf_template_id}`

Returns metadata, `slots[]` (all slots referencing this PDF with `slotIndex`, `bindingMode`, `pinnedPdfVersionId`, `resolvedPdfVersionId`, `resolvedPdfVersionNumber`, `resolvedPdfVersionStatus`, `hasNewerActiveVersion`, `deliverable`, `filenameRule`), resolved schema (`schemaVersionId`, `schemaHash`, `variables`, `inputSchema`, `variableTypes`, `computedSummary`, `sampleData`), and `versions[]` (up to `versionsLimit: 25` published/active versions, each carrying `isCurrentActive`, `isBoundByEmailTemplate`, `boundSlotIndices`). `latestChangelog` comes strictly from `active_version_id`. Missing or unattached PDF → `404 not_found`.

#### 27. `GET /api/v1/email-templates/{id}/attachments/{pdf_template_id}/versions/{pdf_version_id}`

Returns full metadata and JSON payload for one published/active version of an attached PDF: `emailTemplateId`, `emailVersionId`, `emailVersionStatus`, `id`, `pdfTemplateId`, `pdfTemplateName`, `pdfTemplateStatus`, `pdfTemplateEnabled`, `pdfActiveVersionId`, `pdfActiveVersionNumber`, `versionNumber`, `status`, `isCurrentActive`, `isBoundByEmailTemplate`, `boundSlotIndices`, `sourceVersionId`, `sourceVersionNumber`, `kind`, `schemaVersion`, `pageFormat`, `paginationMode`, `layout`, `variables` (raw map), `flatVariables`, `computed`, `computedSummary`, `inputSchema`, `variableTypes`, `sampleData`, `referencedAssets`, `schemaHash`, `varCount`, `changelog`, `updatedAt`, `publishedAt`. PDF `draft` version or unattached PDF → `404 not_found`.

---

## 28–29. Email delivery (Pro+)

Both endpoints require `email` scope + Pro/Business, accept `Idempotency-Key` (24 h), reserve quota at submission, and return `202` + `jobId`.

### 28. `POST /api/v1/deliver` — single high-priority async delivery

Body (strict single-recipient shape):

| Field | Type | Required | Constraints |
| --- | --- | --- | --- |
| `emailTemplateId` | string | yes | Must be enabled with an active version. Unlaunched/disabled (`enabled=false`) → `400 email_template_disabled` (checked first); enabled with no active version → `400 email_template_has_no_active_version` |
| `versionId` | string? | no | Defaults to active; explicit must belong and be active/published — **draft → `400 invalid_template_params`**; unknown → `404 not_found` |
| `to` | string | yes | One valid email address |
| `cc` | string[]? | no | ≤ 50 unique valid addresses (`to + cc <= 51`; each unique CC counts as 1 email quota credit); over → `400 recipient_limit_exceeded` (`maxCc: 50`, `billed: false`) |
| `replyTo` | string? | no | One valid email address |
| `data` | object? | no | Email-owned render data only (used for `subject`, `bodyContent`, and attachment `filenameRule`); default `{}`; must match the email closed `inputSchema` (`422 schema_validation_failed`, `fields[]`) |
| `attachments` | array? | no | Slot-ordered `[{pdfTemplateId, data?}]` matching the template version's defined slots exactly (count + `pdfTemplateId` order; no runtime slot override). Pass `data: {}` (or omit `data`) on any slot to skip validation, rendering, attachment, and PDF quota for that slot. Omit or pass `[]` only when the template defines 0 attachment slots. Every non-skipped PDF template must be enabled with an active/published version (`400 attachment_pdf_not_published`) |
| `channelId` | string? | no | Explicit mail channel; **mutually exclusive** with `routingRuleId` (`400 invalid_deliver_routing`); omit both to use the template binding |
| `routingRuleId` | string? | no | Explicit routing rule; mutually exclusive with `channelId` |

Preflight is synchronous and zero-charge on failure: route preflight (configured/enabled/DNS-verified channel; current delivery workers send only via BYO channels, so `managed_domain` channels are excluded and a route whose only channel is managed-domain fails with `mail_channel_disabled`), email `data` + per-slot `attachments` validation, quota reservation (`1 + unique cc` email credits + active non-skipped PDFs). Attachment render/size failures or synchronous SMTP failures are recorded on the job and release the reservation; a `250 OK` acceptance commits the charge. A later hard bounce does not refund.

Response `202` (actual current shape):

```json
{
  "jobId": "J8kL2mN5pQ9",
  "requestId": "01936a8b-7c4d-7e2f-8a1b-3c4d5e6f7a8b",
  "status": "queued",
  "pollUrl": "/api/v1/jobs/J8kL2mN5pQ9",
  "estimatedAttachments": 1
}
```

- `pollUrl` is a relative path to `GET /api/v1/jobs/{jobId}`; `estimatedAttachments` is the number of active (non-skipped) attachment slots (0..=10).
- The 202 body is intentionally minimal (`jobId`, `requestId`, `status`, `pollUrl`, `estimatedAttachments`) and does **not** include `total` or `statusUrl`.
- Idempotent replay returns the original `202` body (same `jobId`, no re-enqueue, no new charge). `X-Idempotent-Replay` is emitted on render replays, not on deliver replays.

Request example:

```bash
curl -sS -X POST "$API_BASE/deliver" \
  -H "Authorization: Bearer $PDFPOST_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: deliver-CI-2026-0812" \
  -d '{
    "emailTemplateId": "E6fG1hI4jK9",
    "to": "customs@harbor-freight.de",
    "cc": ["ops@northwood-logistics.com"],
    "replyTo": "customs-desk@northwood-logistics.com",
    "data": {
      "customerName": "Harbor Freight GmbH",
      "invoiceNo": "CI-2026-0812"
    },
    "attachments": [
      {
        "pdfTemplateId": "K7mN2pQ9xR4",
        "data": {
          "invoiceNo": "CI-2026-0812",
          "consignee": { "name": "Harbor Freight GmbH" },
          "items": [{ "desc": "Industrial Sensor", "qty": 10, "unitPrice": 45.5 }]
        }
      }
    ]
  }'
```

### 29. `POST /api/v1/deliver/batch` — batch async delivery

Body (**no top-level `attachments` field**):

| Field | Type | Required | Constraints |
| --- | --- | --- | --- |
| `emailTemplateId` | string | yes | Enabled + active version |
| `versionId` | string? | no | As above (draft → `400 invalid_template_params`) |
| `recipients` | object[] | yes | `1..=max_batch_size` (Pro 100 / Business 200; Free disabled); empty → `400 invalid_template_params`; over → `400 batch_limit_exceeded` |
| `recipients[].to` | string | yes | One valid email |
| `recipients[].cc` | string[]? | no | ≤ 50 unique (each unique CC counts as 1 email quota credit) |
| `recipients[].replyTo` | string? | no | Valid email |
| `recipients[].data` | object? | no | Per-recipient email-only data (subject, body, attachment `filenameRule`); default `{}` |
| `recipients[].attachments` | array? | no | Per-recipient slot-ordered `[{pdfTemplateId, data?}]` matching template version slots; pass `data: {}` on a slot to skip rendering and billing that PDF for this recipient |
| `channelId` / `routingRuleId` | string? | no | Mutually exclusive; omit both for template binding |

All-or-nothing preflight: any invalid recipient, attachment, route, or schema failure rejects the entire batch (`422 schema_validation_failed`, `400 attachment_pdf_not_published`, etc.) with **0 quota**. On acceptance, quota is reserved (`sum` of active non-skipped PDF slots across recipients, `sum(1 + unique cc)` email credits) and settled per successful recipient. Batch payloads are stored in R2; if R2 is unconfigured → `503 service_unavailable`.

Response `202` (actual current shape):

```json
{
  "jobId": "J3mN8pQ1xR6",
  "requestId": "01936a8b-7c4d-7e2f-8a1b-3c4d5e6f7a8b",
  "status": "queued",
  "total": 50,
  "pollUrl": "/api/v1/jobs/J3mN8pQ1xR6"
}
```

- `total` = number of recipients. `pollUrl` is relative (both delivery endpoints return `pollUrl`, while `POST /render/batch` returns `statusUrl`).
- Job view (`GET /jobs/{jobId}`): `jobType: "batch_deliver"`, `outputFormat: "email"`, `emailTemplateId`, `versionId` (email version), `total`, `completed`, `failed`, `progressPct`, `billed {pdf, email}`, `deliverySummary`, `totalErrors`, `errors[]` (≤100), timestamps.

---

## Console-only operations (absent from `/api/v1/*`)

These return `404`/`405` on the Open API (and have no MCP tools):

- Template `DELETE`, `PATCH`, `enable`, `disable`, `duplicate` (PDF and email).
- Version `publish`, `create-draft`, `DELETE`, `diff`, `validate` (console validation route), email `test-deliver`.
- Template metadata edits after creation; changing routing binding after create; mail-channel and routing-rule management; workspace image asset upload/confirm/delete; CSV batch (`/api/render/csv*`, `/api/render/batch-token` console variant with CSV); console logs export and batch job downloads (`/api/logs*`, `/api/jobs/{id}/download`).
- API-key management (`/api/settings/api-keys*`), workspace/member/billing endpoints.

Do not invent or call these on `/api/v1/*`. Ask a human to perform them in the console (`https://dash.pdfpost.app`).

## Pagination and query semantics

| Endpoint | Pagination | Ordering | Defaults / caps |
| --- | --- | --- | --- |
| `GET /templates` | `cursor` + `limit` → `nextCursor` | `templateId ASC` | limit `50`, clamped `1..=100` |
| `GET /email-templates` | `cursor` + `limit` → `nextCursor` | `emailTemplateId ASC` | limit `20`, clamped `1..=100` |
| `GET /templates/{id}/versions`, `GET /email-templates/{id}/versions` | none; hard cap 25 | draft first, version desc, created desc | `limit: 25` in response |
| `GET /templates/{id}/logs`, `GET /email-templates/{id}/logs` | none | `createdAt DESC` | limit default `20`, clamped `1..=100`; plan retention cutoff |
| `GET /overview` | none | fixed buckets (`trendGranularity` by range) | `range` default `7d`; `tz` default `UTC` |
| `GET /jobs/{id}` | n/a | n/a | errors capped at 100 |

- Cursors are opaque; send back exactly the `nextCursor` from the previous response. Do not construct or modify them. An invalid cursor → `400 invalid_template_params`.
- `versionId` on email template detail is a **query** param; on all other version-addressed endpoints it is a path segment (`{version_id}`). Render/deliver `versionId` is in the **body**.
- `status` filter defaults to `enabled` on both template lists — a newly created (unlaunched) template is invisible until you pass `status=all`/`unlaunched`/`has_draft` or fetch it by id.

## Current response-shape notes

1. **Email attachment slot fields**: template slots are `{pdfTemplateId, pdfVersionId?, filenameRule}` (duplicate `pdfTemplateId` allowed by slot order). Delivery payloads use slot-ordered `{pdfTemplateId, data?}` (`data: {}` skips that slot). Batch deliveries put `attachments` inside each `recipients[]` item.
2. **Deliver 202 body**: `jobId`, `requestId`, `status`, `pollUrl`, `estimatedAttachments` (single) / `total` (batch).
3. **`validate` response** includes `tempAssets` in addition to `valid`, `requestId`, `templateId`, `versionId`, `recordCount`, `remoteImages`, `unknownFields`, `billed`.
4. **`maxPdfTemplates`**: `10` on Free, `null` on Pro/Business.
5. **`outputMode`**: unsupported — use `output`. Unknown fields on single render requests may be silently ignored.
6. **`GET /jobs/{id}` delivery plan gate**: the handler enforces the job-type scope but does not re-check `allowEmailDelivery`; plan gating is enforced when the delivery is submitted.
7. **`503 asset_storage_not_configured`** does not include `billed: false` in the current error response (though no quota is consumed); `artifact_write_failed` does include `billed: false`.
8. **`isBilled` in template logs** is derived as `billedPdf > 0 || billedEmail > 0`; a successful sync render charges 1 PDF, so a real succeeded row has `billedPdf: 1, isBilled: true`.
9. **`fields[]` entries** in `422 schema_validation_failed` are `{path, code, error}`; `errors[]` entries in `422 template_schema_invalid` are `{path, code, message}`.
10. **Batch body limit**: the API server currently enforces a default 2 MiB JSON body limit; requests above ~2 MiB are rejected with HTTP `413` before the handler (no JSON error body; MCP surfaces `http_413`). Treat ~2 MiB as the effective body limit; this also applies to large `validate` arrays and `deliver*` payloads.
11. **JSON parser errors are plain text**: missing/wrong-type JSON fields (`422`), malformed JSON (`400`), wrong `Content-Type` (`415`), and oversized bodies (`413`) are rejected before the handler and do not have the structured `error`/`requestId` JSON body or `X-Request-Id`/rate headers. Do not look for `error` codes in those responses.
