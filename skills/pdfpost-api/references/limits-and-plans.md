# Limits, Plans, and Quotas

> **When to read this:** before designing a batch, template, email, or retry loop; when checking what a plan allows or why a request hit a quota/rate/batch/size limit; when you need the authoritative numbers for payload fields, previews, logs, versions, attachments, or artifacts.

## How to check the live values

- Call `get_workspace` / `GET /api/v1/workspace` first. It returns the workspace's `planCode`, `quota {pdfLimit, pdfUsed, pdfReserved, pdfRemaining, emailLimit, emailUsed, emailReserved, emailRemaining, periodStart, periodEnd}` (or `null` before the period row exists), `entitlements {allowEmailDelivery, maxPdfTemplates, maxBatchSize, rateLimitRpm, logRetentionDays}`, and the calling key's `scopes`.
- Every `/api/v1/*` response carries `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset` (seconds until window reset) and `X-Request-Id`; `Cache-Control: no-store, private`.
- Plan defaults below come from `pdfpost-api/config/plans.toml` (single source of truth) and the enforcement points in `pdfpost-api/src/**`.
- Current plan codes are only **`free`, `pro`, `business`** (`default_plan = "free"`). Some MCP tool descriptions mention "Scale 1,000+"; no `scale` plan exists in `plans.toml` — do not promise it.

## Plan entitlements (`plans.toml`)

| Entitlement (`plans.toml` key) | Free | Pro | Business | Where it applies / notes |
| --- | ---: | ---: | ---: | --- |
| `pdf_monthly_limit` (handshake `quota.pdfLimit`) | 1,000 | 100,000 | 1,000,000 | Monthly PDF quota per workspace. Charged 1 per rendered PDF (incl. each rendered email attachment). |
| `email_monthly_limit` (handshake `quota.emailLimit`) | 0 | 100,000 | 1,000,000 | Monthly email quota. Charged 1 per successfully sent message. |
| `max_pdf_templates` (handshake `entitlements.maxPdfTemplates`) | 10 | unlimited (`null`) | unlimited (`null`) | Enforced when creating a PDF template in the workspace; over limit → `403 template_quota_exceeded` with `maxPdfTemplates` + `upgradeUrl`. Pro/Business omit the key, so the handshake returns `null` (and MCP `get_workspace` shows `maxPdfTemplates: null`). The `100` shown in `open_api.md`'s example response is illustrative, not the Pro value. |
| `max_batch_size` (handshake `entitlements.maxBatchSize`) | 10 | 100 | 200 | Max items for `POST /render/batch`, max recipients for `POST /deliver/batch`, and max records in a `POST /validate` array. Over limit → `400 batch_limit_exceeded` with `maxBatchSize`. |
| `rate_limit_rpm` (handshake `entitlements.rateLimitRpm`) | 20 | 45 | 90 | Per-workspace API requests per 60-second sliding window (all data-plane endpoints). Over limit → `429 rate_limit_exceeded`. |
| `log_retention_days` (handshake `entitlements.logRetentionDays`) | 7 | 30 | 90 | Template logs are clipped to this window in SQL (`retentionDays` in responses). |
| `allow_email_delivery` (handshake `entitlements.allowEmailDelivery`) | false | true | true | Gates all email template endpoints and `POST /deliver*`; Free → `403 plan_email_not_supported`. Free also cannot create a key with the `email` scope. |
| `allow_custom_domain` | false | true | true | Mail-channel capability; exposed in the billing plan DTO, not in `/api/v1/workspace` entitlements. |
| `max_members` | 10 | 100 | 1,000 | **Present in `plans.toml` only.** It is not in the API `PlanEntitlements` struct, not returned by `/api/v1/workspace`, and the billing plan DTO reports `unlimitedMembers: true`. Do not rely on it for API decisions; treat it as plan-table reference (console-side). |
| `max_mail_channels` | 0 | 3 | 100 | Mail channel quota; enforced when creating channels in the console/control plane. Not in `/api/v1/workspace` entitlements; Free has no channels. |
| Display name (`display.name_en`) | Free · Developer | Pro · Standard | Business · Team | — |
| Price (`pricing.*.amount_cents`, USD) | $0 | $29/mo, $288/yr | $79/mo, $792/yr | Billing/console; irrelevant to API calls except `planCode` checks. |

Account and workspace limits (`plans.toml`):

| Limit | Value | Notes |
| --- | ---: | --- |
| `account_limits.max_workspaces_per_user` | 10 | Per-user membership cap across workspaces (`workspace_membership_limit_reached` on invite/accept). |
| `account_limits.max_owned_free_workspaces` | 1 | Free workspace ownership cap; returned to the console auth context. |
| `workspace_limits.max_active_api_keys` | 50 | Active (unrevoked, unexpired) API keys per workspace; over limit → `409 api_key_limit_exceeded` with `maxActiveKeys`. |
| `workspace_limits.max_mail_routing_rules` | 50 | Routing rules per workspace (console/control plane; `routing_rule_limit_exceeded`). |

## Rate limits and quotas

| Rule | Value | Behaviour |
| --- | --- | --- |
| Workspace API RPM | Free 20 / Pro 45 / Business 90 per 60 s sliding window | Applies to all `/api/v1/*` endpoints (including reads, validate, preview, batch-token, deliver, jobs). `429 rate_limit_exceeded` with `retryAfterSecs`, `limitRpm`, `billed: false`, and `Retry-After` header. All responses include `X-RateLimit-*`. |
| Template SVG preview | **30 runs/hour/workspace** | Separate limiter on `POST /api/v1/templates/{id}/versions/{version_id}/preview` (in addition to workspace RPM). `429 preview_rate_limit_exceeded` with `retryAfterSecs`, `billed: false`. The preview still writes an audit log. |
| Batch-token issuance | **60 requests/min/workspace** | Separate limiter on `POST /api/v1/render/batch-token`. Over limit → `429 rate_limit_exceeded` with `retryAfterSecs` (message "Batch upload token rate limit exceeded…"); no `limitRpm`/`billed` fields on this one. |
| PDF quota | Per plan monthly limit | `429 quota_exceeded` with `metric: "pdf"`, `billed: false`, `upgradeUrl`. Sync render charges 1 on success; batch settles only successful items; failures release reservations. |
| Email quota | Per plan monthly limit | `429 quota_exceeded` with `metric: "email"`, `billed: false`, `upgradeUrl`. A message with N attachments reserves N PDF + 1 email; commits on successful send; releases on synchronous failure/attachment failure. A hard bounce after acceptance does not refund. |
| `validate` / `preview` | 0 quota | `POST /validate` consumes 0 quota and writes no audit; preview consumes 0 PDF quota (but is rate-limited and audited). |
| Idempotent replay | 0 charge | Replays return `billedPdf: 0` / `idempotentReplay: true` or the original `202` without re-charging. |

Quota is reserved per request (`quota_reservations` with a TTL) and settled/released; `pdfRemaining = max(pdfLimit - pdfUsed - pdfReserved, 0)` in the handshake. `GET /workspace` may lazily roll the quota period; a rollover failure is logged but does not block the handshake.

## Template and draft limits

| Item | Limit | Notes |
| --- | --- | --- |
| API/MCP JSON request body (all endpoints) | Documented batch limit 32 MiB; **effective ~2 MiB** | `pdfpost-api` keeps Axum's default 2 MiB JSON body limit, so any Open API/MCP request above ~2 MiB returns HTTP `413` (MCP `http_413`) before the handler. This applies to draft create/update, large `validate` arrays, render batches, and deliver payloads. In practice a PDF draft whose assembled scene JSON approaches the 2 MiB static cap cannot fit in the request envelope; keep drafts comfortably below ~2 MiB total. |
| PDF template list default / max `limit` | 50 / 100 | `GET /api/v1/templates`; `limit` clamped to `1..=100`. Cursor is an opaque keyset cursor over `templateId` ascending; invalid cursor → `400 invalid_template_params`. |
| Email template list default / max `limit` | 20 / 100 | `GET /api/v1/email-templates`; cursor over `id` ascending. |
| `status` filter values | `all \| enabled \| disabled \| unlaunched \| has_draft` | Default `enabled` for both template lists. Invalid → `400 invalid_template_params`. |
| PDF category values | `trade \| logistics \| finance \| general \| other` | Default `trade` on create; `all`/empty means no filter on list. |
| Template name | `1..=80` chars (trimmed) | PDF and email. Empty/too long → `400 invalid_template_params`. |
| Description | ≤ 500 chars | PDF and email (default `""`). |
| `changelog` | ≤ 500 chars | PDF and email. Omitted defaults: PDF create custom layout `通过 API 创建 PDF 草稿模板`, blank layout `新建空白 PDF 草稿模板`; PDF draft create `基于 v{n} 创建草稿` (or `创建草稿`); email create `初始草稿`; email version create `基于 v{n} 创建草稿` / `创建草稿`. |
| Draft `sampleData` | JSON object, ≤ 512 KiB | Must be an object; invalid → `400 invalid_template_params`. |
| PDF draft `layout` + `variables` + `computed` (assembled scene JSON) | ≤ 2 MiB serialized | `MAX_SCENE_JSON_BYTES` in `pdfpost-pdf/src/schema/mod.rs`; save fails if exceeded (`422 template_schema_invalid` / `400`). `layout` is `{unit, page, fonts, pages}`; `variables`/`computed` are sibling fields. |
| PDF template pages | `1..=50` pages | `MAX_TEMPLATE_PAGES`: the static `pages` array of a template must contain 1..=50 pages. Rendered output is separately capped at 50 pages (sync) / 100 pages (batch item) — flow layouts can paginate beyond the static page count. |
| Template variables | ≤ 200 (`MAX_VARIABLES`) | Per-array `itemFields` ≤ 60, `minItems`/`maxItems` ≤ 500, enum choices ≤ 100. `maxLength` / `itemMaxLength` must be `1..=1024`; at render time **any string > 1024 UTF-8 bytes is rejected regardless of `maxLength`** (`MAX_STRING_LENGTH_CAP = 1024`; e.g. a 400-char CJK string is 1200 bytes and fails). |
| Computed formulas | ≤ 100 total; ≤ 512 chars each; AST depth ≤ 16; ≤ 256 nodes | See [pdfpost-pdf-templates](../../pdfpost-pdf-templates/SKILL.md). |
| Bind `#if` nesting | ≤ 8 levels | Bound string default cap 1 KiB; image `src` up to 512 KiB. |
| Scene elements | ≤ 2,000 top-level per page; ≤ 5,000 total recursive; depth ≤ 12 | Engine static checks. |
| Inline `data:image` in saved scene | ≤ 4 KiB | Prefer `builtin:` / existing `asset:<sha256>`; larger inline data is forbidden in saved templates. |
| Workspace template assets | ≤ 5 MiB (SVG ≤ 1 MiB, ≤ 40 MP) | Uploaded/confirmed in the console only; not available on `/api/v1/*` or MCP. |
| Remote images in render data | ≤ 20 unique URLs per request | Remote fetch is off by default; requires an allowlist and HTTPS. |
| Draft versions per template | 1 `draft` at a time | Second create → `409 draft_already_exists`; only `draft` versions accept `PUT` (`409 template_version_not_draft`). |
| Version list | ≤ 25 latest versions, no pagination cursor | Response includes `"limit": 25` and `hasDraft`. Order: draft first, then version number desc, created time desc. |
| Template logs | ≤ 100 rows per request, default `limit` 20 | `retentionDays` = plan value; filters: PDF logs `status`, `channel`, `source`; email logs `status`, `source`. |
| Preview pages | Truncated at 30 pages (`truncated: true`) | `DEFAULT_MAX_PREVIEW_PAGES = 30`; format is `svg` only; `override` forbidden; `data` must be an object. |
| Template preview body | `{format?, data?, override?}` | Non-`svg` format or any `override` → `400 invalid_template_params`. |
| Email template `bodyContent` | ≤ 512 KiB | Bytes, not characters. |
| Email `subject` | ≤ 500 chars | Forbids `\r`, `\n`, `\0`; trimmed. |
| Email variable types | `string \| number \| boolean \| date \| enum` | Email-owned variables only; no `image`/`array`/`object`; dotted keys 1..=4 segments. PDF variables instead allow `string \| number \| boolean \| image \| color \| array`. |
| Attachment slots | ≤ 10 (`slotIndex` 0..=9) | `{pdfTemplateId, pdfVersionId?, filenameRule, dataPath?}`; `filenameRule` 1..=240 chars, no CR/LF/NUL; `dataPath` dotted 1..=4 segments. |

## Render, batch, and temporary image limits

| Item | Limit | Notes |
| --- | --- | --- |
| Sync render `data` | Exactly one JSON object | Arrays → `400 invalid_render_params`; inline `typst`/`scene` → rejected (`400 typst_inline_forbidden`). Unknown fields such as `layout`/`filenameRule`/`outputMode` are ignored by the API DTO, not applied. |
| Sync render pages | ≤ 50 pages | `DEFAULT_MAX_OUTPUT_PAGES_SYNC`; over → `400 page_limit_exceeded` with `actualPages`, `maxPages`, `billed: false`. |
| Sync render `filename` | Output name sanitized and capped at 120 chars (incl. `.pdf`) | `MAX_DOWNLOAD_FILENAME_CHARS`; MCP accepts `filename` up to 160 chars. Path separators/unsafe chars are replaced. |
| Batch `data` | Non-empty array of objects, `1..=max_batch_size` | Empty/non-object → `400 invalid_render_params`; over → `400 batch_limit_exceeded`. |
| Batch pages per item | ≤ 100 pages | `DEFAULT_MAX_OUTPUT_PAGES_ASYNC`. |
| Batch request body | Documented ≤ 32 MiB; **effective ~2 MiB today** | The worker rejects stored payloads > 32 MiB and MCP accepts request bodies up to 36 MiB by default (`PDFPOST_MCP_MAX_BODY_BYTES`). However, `pdfpost-api` does not raise Axum's default **2 MiB** JSON body limit, so any Open API/MCP request whose JSON body exceeds ~2 MiB is rejected with HTTP `413` (MCP tool error `http_413`) before the handler runs. Keep batch `data`/`recipients` payloads under ~2 MiB and split into multiple batches. |
| Batch `filename` | ZIP name, sanitized to ≤ 120 chars (incl. `.zip`) | MCP accepts up to 200 chars. |
| `filenameRule` | 1..=240 chars | Validated before enqueueing; must be a valid bind string (e.g. `CI-{{invoiceNo}}.pdf`). Per-entry filename stem is sanitized and capped at 76 chars; duplicate names are disambiguated. |
| Batch output | One `.zip` archive, async `202` | Success items are billed; failed items are not. |
| `batchToken` | Opaque token, 1..=8192 chars (MCP schema) | Required when render data references `tmp:{batch_id}/{file_id}.webp`. Issued by `POST /render/batch-token`; expires in **900 s**. |
| Batch-token files | `1..=200` WebP files per batch | API accepts `image/webp` only; `contentLength` `1..=524288` bytes (512 KiB); `clientRef` `1..=120` chars. `existingBatchToken` appends more slots to the same batch (total ≤ 200). |
| Upload slot | Signed `PUT` URL valid **120 s** | Must send exact `requiredHeaders` from the slot (Content-Type/Content-Length are signed). |
| Temporary WebP | Static WebP, ≤ 512 KiB, ≤ 40 MP | Animated/invalid WebP rejected; render-time dynamic image references must be `tmp:{batch_id}/{file_id}.webp`; `asset:`/`https://`/`data:` in dynamic data → `400 temp_asset_protocol_forbidden` (template-owned assets are unaffected). |
| Batch-token R2 requirement | R2 must be configured | Otherwise `503 asset_storage_not_configured`. `POST /render/batch` also returns `503 asset_storage_not_configured` when R2 is unconfigured. |
| Artifact output | Presigned URL 900 s; object 24 h | Only `POST /render` with `output: "artifact"`; R2 key `artifacts/temp/<workspace>/render-<requestId>.pdf`; a replay within 24 h re-signs a fresh 15-min URL. |

## Email delivery limits

| Item | Limit | Notes |
| --- | --- | --- |
| `to` | One valid email address | Strict single-recipient body for `POST /deliver`; use `/deliver/batch` for many. |
| `cc` | ≤ 10 unique addresses | `to + cc <= 11`; over → `400 recipient_limit_exceeded` with `maxCc: 10`, `billed: false`. |
| `recipients[]` (batch) | `1..=max_batch_size` (Pro 100 / Business 200; Free disabled) | Over → `400 batch_limit_exceeded`; empty → `400 invalid_template_params`. Any recipient/schema failure rejects the whole batch (`422 schema_validation_failed`, 0 quota). |
| Attachment slots | ≤ 10 per message | Omit `attachments` to use the template's default slots; `[]` sends none; explicit array overrides. |
| Rendered attachments | ≤ 18 MiB total per message | Original bytes combined. On the async `deliver*` path the worker aborts before sending and records `attachments_size_exceeded` on the job item (quota released); the console test-send endpoint returns `400 attachments_size_exceeded` (`actualBytes`, `maxBytes`, `billed: false`). |
| Attachment PDF template | Must be enabled with active/published version | Otherwise `400 attachment_pdf_not_published`; optional `pdfVersionId` pin must belong to the PDF template and be `active`/`published`. |
| Email template for delivery | Enabled + active version | Unlaunched/disabled template (`enabled=false`) → `400 email_template_disabled` (checked first); `email_template_has_no_active_version` is only reachable for an enabled template with no active version (console enable/defensive); explicit draft `versionId` → `400 invalid_template_params`; unknown `versionId` → `404 not_found`. |
| Routing override | `channelId` XOR `routingRuleId` | Both → `400 invalid_deliver_routing`; neither → template binding. Missing/disabled/DNS-unverified channel → `400 mail_channel_not_configured` / `mail_channel_disabled` / `mail_channel_dns_not_verified`. |
| Batch/async payload storage | R2 required | Without object storage, `deliver*` returns `503 service_unavailable` ("Object storage is not configured for async email delivery payloads."). |
| Delivery receipt | `get_job` | Terminal statuses as for renders; `deliverySummary` aggregates webhook feedback; up to 100 `errors[]`; single-delivery success adds `messageId`, `channelId`, `routingMatchedBy`. Delivery job reads need the `email` scope (plan gating is enforced when email endpoints/delivery are called; the job-read handler itself authenticates with `render` or `email` and then requires the matching job-type scope). |

## Async jobs, idempotency, and artifacts

| Item | Limit / behaviour | Notes |
| --- | --- | --- |
| Job statuses | `queued \| processing \| assembling \| succeeded \| partial_failed \| failed` | `progressPct` 0–100. `errors[]` ≤ 100 items; `totalErrors` is the real count. |
| Batch ZIP artifact | Stored 24 h; each `get_job` mints a fresh 15-min URL | When expired: `downloadUrl: null`, `artifactExpiresAt` present, `artifactExpired: true` (HTTP 200, not an error). |
| Sync artifact | Stored 24 h; presigned URL 15 min | `artifactExpired` is `false` on creation/replay; after the 24 h idempotency window a new request renders and charges again. |
| Idempotency window | 24 h | Applies to `/render`, `/render/batch`, `/deliver`, `/deliver/batch`. `Idempotency-Key` / `idempotencyKey` max 128 chars; per workspace + endpoint. |
| Idempotency in-flight lock | 120 s | A concurrent same-key request gets `409 idempotency_key_in_progress` (`retryAfterSecs: 2`). |
| Idempotency payload mismatch | `409 idempotency_key_payload_mismatch` | `billed: false`. For `render`, `output` is in the hash only when `artifact`; stream vs artifact under the same key mismatches. For `deliver*`, the exact request body is hashed. |
| Artifact URL safety | 15-min presigned GET; artifact 24 h | No API key needed to download; bearer-like. Do not log/share. MCP does not proxy or store. `503 asset_storage_not_configured` / `503 artifact_write_failed` → no charge (only `artifact_write_failed` includes `billed: false`; neither consumes quota). |

## MCP transport and input-schema limits

MCP-side Zod schemas are stricter than the raw API in a few places and reject unknown arguments (`strict()`). Effective MCP limits:

| Field / setting | Limit |
| --- | --- |
| MCP request body | Default **36 MiB** (`PDFPOST_MCP_MAX_BODY_BYTES=37748736`; configurable `1024`..`64 MiB`). This is only the MCP transport cap: the upstream API's effective JSON body limit is Axum's **2 MiB** default, so payloads over ~2 MiB still fail with `413`/`http_413`. |
| Upstream timeout | Default **60,000 ms** (`PDFPOST_MCP_UPSTREAM_TIMEOUT_MS`; configurable `5000`..`600000`). Covers connect + response-body read. Route `maxDuration = 600`. |
| CORS | Default deny any `Origin` (`403 forbidden_origin`); `PDFPOST_MCP_CORS_ORIGINS` = comma-separated origins or `*`. |
| IDs (`templateId`, `versionId`, `jobId`, `emailTemplateId`, etc.) | 1..=128 chars |
| `q` | ≤ 512 chars; `cursor` ≤ 2048; `tz` ≤ 64; `locale` ≤ 32 |
| `limit` | 1..=100 |
| `schemaVersion` | Integer 1..=10 |
| `batchToken` / `existingBatchToken` | 1..=8192 chars |
| `idempotencyKey` | 1..=128 chars |
| `render_pdf.filename` | ≤ 160 chars |
| `render_pdf_batch.filename` | ≤ 200 chars |
| `filenameRule` (batch render + attachment slots) | 1..=240 chars (MCP validates 240 before calling upstream) |
| `cc` / batch recipient `cc` | ≤ 10 addresses |
| `attachments` | ≤ 10 slots |
| `data` | render: object; batch render: array min 1; validate: object or non-empty array |
| `files` (batch token) | 1..=200; `clientRef` 1..=120; `contentLength` integer 1..=524288 |

## Field and payload quick reference for template creation

Use this when building `POST /api/v1/templates`, `POST /api/v1/email-templates`, or the matching MCP tools. Authoring syntax is covered in the two template skills.

| Field | PDF template | Email template | Notes |
| --- | --- | --- | --- |
| `name` | required, 1..=80 chars | required, 1..=80 chars | Trimmed. |
| `description` | optional, ≤ 500 | optional, ≤ 500 | Defaults to `""`. |
| `category` | optional `trade\|logistics\|finance\|general\|other` (default `trade`) | n/a | PDF only. |
| `changelog` | optional, ≤ 500 | optional, ≤ 500 | Defaults vary (see above). |
| `schemaVersion` | optional int (default `2`) | n/a | Scene JSON v2. |
| `layout` | optional object (`{unit, page, fonts, pages}`); XOR `sourceLibraryId` | n/a | Omitted → blank A4 v2 draft (variables/sampleData/computed are ignored in blank mode). |
| `sourceLibraryId` / `locale` | optional clone from official library (locale e.g. `zh-CN`) | n/a | Cannot combine with `layout` (`400 invalid_template_params`); missing library template → `404`. |
| `variables` | optional object (default `{}`) | optional object (default `{}`) | PDF var types `string\|number\|boolean\|image\|color\|array`; email var types `string\|number\|boolean\|date\|enum`. |
| `computed` | optional object or `null` | n/a | PDF only; on draft update omitted/`null` clears it. |
| `sampleData` | optional object, ≤ 512 KiB | optional object, ≤ 512 KiB | Must be an object. |
| `subject` / `bodyFormat` / `bodyContent` | n/a | optional on create; `bodyFormat` `html\|text\|markdown` (default `html`); subject ≤ 500; body ≤ 512 KiB | On update all three are required. |
| `attachments` | n/a | optional array ≤ 10 slots; default `[]` | Slot: `{pdfTemplateId, pdfVersionId?, filenameRule, dataPath?}`. |
| `mailBindingType` / `mailRoutingRuleId` / `mailChannelId` | n/a | optional; `rule` requires rule id and no channel id; `channel` requires channel id and no rule id; IDs must belong to the workspace | Omit all to leave the draft unbound; a human must bind before publish. |

## Public anonymous plane (for separation only)

Not part of the 26 `/api/v1/*` endpoints and not authenticated by API keys: `/api/public/templates*` (60 rpm/IP), `/api/public/render` (20 rpm/IP, ≤ 30 pages, `data:`/`builtin:` images only; disabled entirely when `PUBLIC_RENDER_ENABLED` is off → 404). Agents working on workspace templates should not call it.

## Common wrong assumptions

- **"Free allows 3 PDF templates."** Stale. Free allows **10** (`plans.toml`, enforced in `workspace_templates.rs`); Pro/Business are unlimited.
- **"Business has 10 mail channels."** Stale. Business has **100** (Pro 3, Free 0).
- **"Scale plan exists."** Not in `plans.toml`; only `free`, `pro`, `business`.
- **"Pro workspace handshake returns `maxPdfTemplates: 100`."** No — it returns `null` (unlimited); the `100` in the Open API doc example is illustrative.
- **"`max_members` is enforced by the API."** It is in `plans.toml` but not in the API entitlement struct or `/workspace`; don't build API logic around it.
- **"MCP body limit = API batch limit = 32 MiB."** MCP request body defaults to 36 MiB and the documented batch payload limit is 32 MiB, but the current API keeps Axum's **2 MiB** default JSON body limit; payloads above ~2 MiB return `413` (MCP `http_413`). Treat ~2 MiB as the effective request-body ceiling and split large batches.
- **"`attachment` example uses `templateId`/`versionId`/`filename`."** Actual slot fields are `pdfTemplateId`, `pdfVersionId`, `filenameRule`, `dataPath` (see `schema_merger.rs` and MCP `attachmentSlotSchema`; the `email_template.md` §5.2 example is stale).

## Sources

- `pdfpost-api/config/plans.toml` — plans, quotas, RPM, retention, channels, batch size, account/workspace limits.
- `pdfpost-api/src/config.rs` — `PlanEntitlements` (`max_pdf_templates` is `Option<i32>`), `WorkspaceLimits`, `AccountLimits`.
- `pdfpost-api/src/pdf_templates/workspace_templates.rs` — `max_pdf_templates` enforcement; `src/error.rs` — `template_quota_exceeded`, `batch_limit_exceeded`, `quota_exceeded`, `page_limit_exceeded`, etc.
- `pdfpost-api/src/overview.rs` — `/api/v1/workspace` and `/api/v1/overview` responses.
- `pdfpost-api/src/pdf_templates/data_plane.rs`, `src/pdf_templates/versions.rs`, `src/pdf_templates/render_batch_tokens.rs` — template list limits, version cap 25, logs cap 100, render/batch, filename caps, preview.
- `pdfpost-api/src/email_templates/{mod,data_plane,versions,schema_merger,templates}.rs` — email limits, slots, cc, attachments, delivery, logs.
- `pdfpost-api/src/pdf_render.rs` — `MAX_FILENAME_RULE_CHARS=240`, `MAX_DOWNLOAD_FILENAME_CHARS=120`, `IDEMPOTENCY_TTL_HOURS=24`, `ARTIFACT_DOWNLOAD_PRESIGN_SECS=900`, `SYNC_ARTIFACT_TTL_SECS=86400`, `MAX_SYNC_IDEM_PDF_BYTES=50 MiB`, `page_limit_exceeded`.
- `pdfpost-api/src/quota_engine.rs` — reserve/settle/release and `metric` selection.
- `pdfpost-pdf/src/service.rs` — `DEFAULT_MAX_OUTPUT_PAGES_SYNC=50`, `DEFAULT_MAX_OUTPUT_PAGES_ASYNC=100`, `DEFAULT_MAX_PREVIEW_PAGES=30`; `src/schema/mod.rs` — scene/template limits.
- `pdfpost-mcp/src/lib/mcp/tools/{shared,pdf,email,render,deliver,jobs}.ts`, `src/lib/config.ts` — MCP input limits and env defaults.
- `architecture/apis/open_api.md` §1.3, §2, §5–§9; `architecture/apis/pdf_template.md` §7, §9; `architecture/apis/email_template.md` §5–§6; `architecture/designs/pdf_render_jobs.md` §1.1–§2.5.
