# Errors, Idempotency, and Retries

> **When to read this:** when a call fails and you need the exact error code, status, extra fields, and fix; when deciding whether a retry is safe or billable; when designing idempotent retries; when handling `429`/`Retry-After`; or when dealing with artifact URLs and their expiry.

## Error response shapes

### Open API (`/api/v1/*`)

Non-2xx responses are JSON:

```json
{
  "error": "insufficient_scope",
  "message": "This API key is missing the required `render` scope.",
  "requestId": "01936a8b-7c4d-7e2f-8a1b-3c4d5e6f7a8b",
  "requiredScope": "render"
}
```

- `error` (string code) and `message` (human-readable) are always present; `requestId` is present on errors produced by the API error handler (use it for support/audit correlation).
- Extra fields depend on the error: `requiredScope`, `retryAfterSecs`, `limitRpm`, `billed`, `upgradeUrl`, `maxBatchSize`, `maxCc`, `actualBytes`, `maxBytes`, `actualPages`, `maxPages`, `maxPdfTemplates`, `maxActiveKeys`, `metric`, `path`, `sources[]`, `fields[]`, `errors[]`, `diagnostics[]`, `asset`, `maxRemoteImages`, `actualPages`, `pausedReason`, `referencedBy[]`, `breakingChanges[]`.
- `429` responses with `retryAfterSecs` also carry the HTTP `Retry-After` header (seconds, minimum 1).
- All responses (success and error) carry `X-Request-Id`, `Cache-Control: no-store, private`, and `X-RateLimit-*`.
- `4xx` validation errors consume no quota. `billed: false` is included on many domain errors but not all (`invalid_template_params`, `invalid_api_key_*`, `unauthorized`, `insufficient_scope`, `plan_email_not_supported`, `not_found`, `template_version_not_draft`, `draft_already_exists`, `email_template_has_no_active_version`, `email_template_routing_required`, `invalid_deliver_routing`, etc. omit it). Absence of `billed` never means a charge occurred on a failed request.

### Extractor-level rejections (plain text, no error JSON)

Before a handler runs, Axum's `Json` extractor can reject the request. These responses are **plain text**, not the `{error, message, requestId}` envelope, and have no `X-Request-Id`/rate headers (the handler's auth and error wrapper never run):

| Condition | HTTP | Typical body |
| --- | ---: | --- |
| Malformed JSON syntax | `400` | `Failed to deserialize the JSON body into the target type: ...` |
| Missing required body field / wrong JSON type | `422` | e.g. `Failed to deserialize the JSON body into the target type: missing field` + the field name |
| Wrong or missing `Content-Type` (not `application/json`) | `415` | `Expected request with Content-Type: application/json` |
| Request body larger than Axum's default ~2 MiB limit | `413` | `Failed to buffer the request body: length limit exceeded` |

- MCP surface: the upstream non-JSON body is wrapped as a tool error `{error: "http_<status>", message: "<upstream text>", httpStatus: <status>}` (no `hint`; e.g. `http_422`). Many input mistakes are caught earlier by MCP's strict Zod schemas, but raw HTTP callers (and a few upstream-only constraints) see these plain-text responses.
- This is distinct from handler errors: `400 invalid_template_params`, `400 invalid_render_params`, `422 schema_validation_failed`, etc. have the JSON envelope with `error`/`message`/`requestId` and optional `fields[]`.

### MCP tool failures (`isError: true`)

Expected API failures never throw JSON-RPC errors; the tool returns:

```json
{
  "isError": true,
  "structuredContent": {
    "error": "insufficient_scope",
    "message": "This API key is missing the required `render` scope.",
    "requiredScope": "render",
    "httpStatus": 403,
    "requestId": "01936a8b-7c4d-7e2f-8a1b-3c4d5e6f7a8b",
    "rateLimit": { "limit": 45, "remaining": 44, "reset": 30 },
    "hint": "Add scope `render` to this API key in the PDFPost console, or use a key that has it."
  },
  "content": [
    { "type": "text", "text": "PDFPost API error (HTTP 403, insufficient_scope, requestId=...)\nhint: ...\n{...}" }
  ],
  "_meta": { "pdfpost": { "httpStatus": 403, "requestId": "...", "rateLimit": { "limit": 45, "remaining": 44, "reset": 30 } } }
}
```

- `structuredContent` = upstream error body + `httpStatus` + `requestId` (if absent from body) + `rateLimit` + `retryAfterSecs` (from `Retry-After` or body) + `hint`.
- `content[0].text` = `PDFPost API error (HTTP <status>, <code>[, requestId=<id>])` + optional metadata line + `hint:` + pretty JSON. The session remains usable; fix and call again.
- **Transport failures** (no upstream HTTP response) are also `isError: true`:

| `error` | Cause | `retryable` | Hint / action |
| --- | --- | --- | --- |
| `upstream_timeout` | Upstream did not respond within `PDFPOST_MCP_UPSTREAM_TIMEOUT_MS` (default 60 s; covers connect + body read) | true | Retry once; for large renders raise the server timeout (up to 600000 ms) and the client tool timeout together. |
| `upstream_network` | Network/DNS/TLS failure, connection refused, or interrupted body | true | Check the MCP server can reach `PDFPOST_API_BASE_URL`; retry with backoff. Avoid blind retries for non-idempotent billed submissions. |
| `upstream_aborted` | Client disconnected or cancelled the call | false | The request may or may not have reached PDFPost. Check jobs / re-read state before retrying billed submissions. |
| `upstream_invalid_response` | Expected JSON/PDF but got wrong content type, malformed JSON, or an empty PDF body | true | Check `PDFPOST_API_BASE_URL` and API deployment; retry once. |

- **Local MCP failures**: `invalid_artifact_response` (upstream artifact response missing/malformed/non-http(s) `downloadUrl`; retry or use `output:"stream"`) and `internal_error` (unexpected server error; check MCP logs).
- **MCP HTTP-layer errors** (before JSON-RPC; returned as JSON `{error, message}`, not as a tool result): `401 unauthorized` (+ `WWW-Authenticate: Bearer realm="pdfpost-mcp"`), `403 forbidden_origin`, `405 method_not_allowed` (`Allow: POST, OPTIONS`), `404` for unknown paths including `/api/artifacts/*`, `500 configuration_error` / `internal_error`. Harnesses surface these as connection/request failures.
- **MCP input-schema failures** (missing/unknown arguments, wrong types) are rejected by the SDK before the tool runs (`isError: true`); no upstream call is made.

### `hint` coverage in MCP

`result.ts` adds a `hint` for: `unauthorized`, `invalid_api_key`, `api_key_revoked`, `api_key_expired`, `insufficient_scope`, `plan_email_not_supported`, `rate_limit_exceeded`, `preview_rate_limit_exceeded`, `draft_already_exists`, `template_version_not_draft`, `template_disabled`, `not_found`, `invalid_template_params`, `invalid_render_params`, `schema_validation_failed`, `variable_schema_conflict`, `batch_limit_exceeded`, `quota_exceeded`, `template_quota_exceeded`, `mail_channel_quota_exceeded`, `attachment_pdf_not_published`, `attachments_size_exceeded`, `recipient_limit_exceeded`, `invalid_deliver_routing`, `email_template_disabled`, `email_template_has_no_active_version`, `email_template_routing_required`, `template_version_not_published`, `template_has_no_active_version`, `typst_inline_forbidden`, `render_batch_token_invalid`, `temp_asset_etag_mismatch`, `temp_asset_too_large`, `temp_asset_protocol_forbidden`, `render_timeout`, `render_failed`, `asset_storage_not_configured`, `artifact_write_failed`. Unknown codes fall back to generic hints for `401`/`403`/`429`; codes without a specific hint (e.g. `idempotency_key_payload_mismatch`, `idempotency_key_in_progress`, `page_limit_exceeded`, `service_unavailable`, `render_batch_token_forbidden`) have no `hint` — read `error`/`message`/extra fields.

## HTTP status and error-code matrix

### 400 — Bad request / validation / domain preconditions

| `error` | Typical trigger / extra fields | Fix / retryable |
| --- | --- | --- |
| *(plain-text `400`, no `error` code)* | Malformed JSON syntax rejected by the Axum extractor; not the JSON envelope | Fix the JSON syntax; no quota. |
| `invalid_api_key_params` | Control-plane key create: name not 1..=80, bad scope, only `workspace:read`, bad `expiresIn` | Console only; fix input. |
| `invalid_template_params` | Bad name/description/category/changelog/sampleData; bad `status`/`category`/`range`/`tz`/cursor; preview `format` ≠ svg or `override`; `sourceLibraryId` + `layout` together; email subject/body/routing/draft `versionId`; template/schema issues surfaced as params | Fix payload; no quota. |
| `invalid_render_params` | Missing `templateId`; `data` not an object / empty array / non-object item; bad `output`; bad `filenameRule` (>240 or invalid Liquid syntax); `batchToken` file spec invalid (wrong content type/zero length); `Idempotency-Key` >128 chars | Fix payload; no quota; `billed:false`. |
| `batch_limit_exceeded` | `data`/`recipients` exceed plan `maxBatchSize` (also `validate` arrays) — extra `maxBatchSize`, `billed:false` | Reduce items to ≤ `get_workspace.entitlements.maxBatchSize`, or split. |
| `page_limit_exceeded` | Rendered output exceeds safety page limit (sync 50, async item 100) — `actualPages`, `maxPages`, `billed:false` | Reduce content/pages or split; check template pagination. |
| `template_disabled` | Render/validate target template is unlaunched or disabled — `billed:false` | A human must publish and enable it. |
| `template_version_not_published` | Explicit `versionId` is a `draft` on render/validate — `billed:false` | Omit `versionId` (use active) or use a published version id. |
| `template_has_no_active_version` | Console enable of a never-published PDF template (`billed:false` absent) | Console action; publish first. |
| `typst_inline_forbidden` | Inline `typst`/`scene` payload or `kind:"typst"` — `billed:false` | Use a published `templateId`; workspace templates are Scene JSON only. |
| `variable_schema_conflict` | Email-owned variable vs attachment variable (or two attachments) conflict — `path`, `sources[]`, `billed:false` | Rename, align types, or isolate with `dataPath`. |
| `attachment_pdf_not_published` | Attachment PDF template disabled/unlaunched/no active version, or bad `pdfVersionId` — `billed:false` | Publish/enable the PDF template or fix/omit the pin. |
| `attachments_size_exceeded` | Combined rendered PDF attachments > 18 MiB — `actualBytes`, `maxBytes`, `billed:false`. Returned synchronously by console test-send; on async `/deliver*` the same code appears as a job item `errorCode` (`202` was already returned and the reservation is released) | Reduce attachment count/size. |
| `recipient_limit_exceeded` | `cc` > 10 unique (or `to + cc` > 11) — `maxCc: 10`, `billed:false` | Split delivery or use batch. |
| `invalid_deliver_routing` | Both `channelId` and `routingRuleId` | Send only one, or neither (template binding). |
| `email_template_disabled` | Delivery target email template unlaunched/disabled — `billed:false` | Publish + enable, or pass a valid `versionId` on an enabled template. |
| `email_template_has_no_active_version` | Console enable before any publish; defensive delivery fallback for an enabled template with no active version (an unlaunched/disabled template returns `email_template_disabled` first) | Publish a version first. |
| `email_template_routing_required` | Console publish before binding a channel/rule | Human binds routing in console. |
| `mail_channel_not_configured` / `mail_channel_disabled` / `mail_channel_dns_not_verified` / `mail_channel_circuit_broken` | Route preflight: no channel/rule bound, channel disabled/DNS unverified/circuit-broken; `mail_channel_disabled`/`circuit_broken` may include `pausedReason`. Current delivery workers send only through BYO channels (`byo_resend`, `byo_smtp`, `byo_ses`); a route whose only channel is `managed_domain` is excluded and fails with `mail_channel_disabled` | Bind/choose a healthy BYO channel or fix DNS/circuit in console. |
| `render_batch_token_invalid` | `batchToken` missing when `data` has `tmp:` refs, malformed/expired/tampered, wrong workspace/channel, or temp ref not in manifest — `billed:false` | Call `create_render_batch_token` again; pass `batchToken` + matching `tmp:` keys. |
| `temp_asset_protocol_forbidden` | Dynamic image value in `data` uses `asset:`/`https://`/`data:` instead of `tmp:` — `billed:false` | Use `tmp:{batchId}/{fileId}.webp` via batch-token. |
| `temp_asset_not_found` | Referenced temp object missing/expired — `asset`, `billed:false` | Re-upload via batch-token. |
| `temp_asset_invalid_webp` | Not a static WebP, RIFF length mismatch, animated, or >40 MP — `billed:false` | Re-encode as static WebP ≤512 KiB. |
| `asset_not_found` / `asset_invalid_format` / `asset_remote_disabled` / `asset_ssrf_blocked` / `remote_image_limit_exceeded` (extra `maxRemoteImages`, `billed:false`) | Template/data image reference problems (workspace asset missing, invalid image, remote fetching off, SSRF block, >20 unique remote URLs) | Fix asset refs; remote images require server allowlist; use pre-existing workspace assets. |
| `csv_parse_failed` / `csv_mapping_invalid` / `csv_empty` | Console CSV batch only | Not Open API/MCP. |

### 401 — Authentication

| `error` | Trigger | Fix |
| --- | --- | --- |
| `unauthorized` | Missing `Authorization`, non-Bearer scheme, or token not `ppk_` + 43 chars (47 total). On MCP: missing/malformed key returns HTTP `401` with `WWW-Authenticate` before JSON-RPC. | Send `Authorization: Bearer ppk_...`; check for whitespace/typos; DSH: `expandTemplates: true`; Cursor/Windsurf: env var set. |
| `invalid_api_key` | Unknown key hash (or wrong deployment). | Use a key from the same PDFPost deployment/workspace. |
| `api_key_revoked` | Key revoked or workspace soft-deleted. | Use another active key or create one in the console. |
| `api_key_expired` | `expires_at <= now()`. | Create a new key in the console. |

### 403 — Authorization / plan

| `error` | Trigger / extra | Fix |
| --- | --- | --- |
| `insufficient_scope` | Key lacks required scope — `requiredScope`. For `validate` the value is `"render or templates:read"`; for `get_job` it is the job-type scope. | Add the reported scope in the console (or use another key). |
| `plan_email_not_supported` | Free workspace calling email template/delivery endpoints, or creating an `email`-scoped key — `upgradeUrl: "/app/billing"` | Upgrade to Pro/Business. |
| `template_quota_exceeded` | Workspace reached `maxPdfTemplates` (Free 10; Pro/Business unlimited) — `maxPdfTemplates`, `upgradeUrl` | Delete a template in the console or upgrade. |
| `forbidden` | Console RBAC (Member attempting Owner/Admin-only action) | Console only. |
| `render_batch_token_forbidden` | Batch token belongs to another workspace/user (console channel mismatch) — `billed:false` | Use a token issued by the same channel/workspace. |
| `forbidden_origin` | **MCP HTTP layer only**: request carried a disallowed `Origin` | Use a CLI/harness client or have the operator set `PDFPOST_MCP_CORS_ORIGINS`. |

### 404 — Not found

| `error` | Trigger | Fix |
| --- | --- | --- |
| `not_found` | Template/version/email template/logs/job not found or belongs to another workspace; library template missing; unknown route (including `/api/artifacts/*` and console-only paths on `/api/v1/*`). | Re-list and re-check IDs; do not use IDs from another workspace; console-only actions are not API endpoints. |

### 409 — Conflicts

| `error` | Trigger / extra | Fix |
| --- | --- | --- |
| `draft_already_exists` | Template already has a draft (create version, or clone source is a draft). | Update the existing draft; or ask a human to publish/delete it in the console before creating a new draft. |
| `template_version_not_draft` | `PUT` on a non-draft version. | Only `draft` ids are writable; create a new draft version first. |
| `idempotency_key_payload_mismatch` | Same `Idempotency-Key` reused with a different payload (on the same endpoint) — `billed:false` | Reuse the exact original payload, or use a new key for a new request. For `render`, `output` is part of the hash in artifact mode. |
| `idempotency_key_in_progress` | Same key + same payload is still being processed — `retryAfterSecs: 2`, `billed:false` | Wait ~2 s and retry, or poll the job if the first call may have succeeded. |
| `pdf_template_in_use` / `pdf_schema_breaking_change` / `template_must_be_disabled` / `email_template_must_be_disabled` / `cannot_delete_only_draft` / `asset_in_use` | Console lifecycle conflicts (`referencedBy[]`, `breakingChanges[]`) | Console only; resolve references. |
| `api_key_limit_exceeded` | 50 active keys — `maxActiveKeys` | Revoke unused keys in the console. |

### 412 / 413 — Payload and preconditions

| `error` | Status | Trigger |
| --- | --- | --- |
| `temp_asset_etag_mismatch` | `412` | Temporary WebP object changed after verification / ETag mismatch (`asset`, `billed:false`); re-upload and retry the render. |
| `asset_too_large` | `413` | Template asset exceeds max (`maxBytes`, `billed:false`); console asset flow. |
| `temp_asset_too_large` | `413` | Temporary WebP > 512 KiB (`maxBytes: 524288`, `billed:false`); re-encode. |
| *(plain-text `415`, no `error` code)* | `415` | Missing or non-`application/json` `Content-Type` on a JSON endpoint. MCP wraps as `http_415` if it reaches the API. | Send `Content-Type: application/json` (MCP does this automatically). |
| `http_413` (plain extractor 413; MCP code) | `413` | JSON request body exceeds the **effective ~2 MiB API limit** (Axum default; the documented batch limit of 32 MiB is not yet wired in the API). The body may be a plain-text rejection, not the standard error JSON, and may not carry `X-Request-Id`/rate headers because it is rejected before the handler; MCP wraps non-JSON errors as `http_413`. Fix: split `data`/`recipients` into smaller batches so each request body stays under ~2 MiB. No quota is charged. |

### 422 — Unprocessable content

| `error` | Trigger / extra | Fix |
| --- | --- | --- |
| *(plain-text `422`, no `error` code)* | `422` | Missing required JSON body field or wrong JSON type rejected by the Axum extractor (e.g. missing `templateId`, `data` not an object). MCP wraps as `http_422` if it reaches the API. | Fix the request body shape/types; distinct from `schema_validation_failed` (which is about `data` values). |
| `schema_validation_failed` | `data` fails the closed template/merged schema — `fields[]` (up to 50; each `{path, code, error}`), `billed:false`. Codes: `required`, `type_mismatch`, `max_length`, `invalid_enum`, `out_of_range`, `invalid_color`, `invalid_image_ref`, `array_too_short`, `array_too_long`, `remote_image_disabled`. | Fix `data` per field paths; run `validate_render` first (free). |
| `template_schema_invalid` | Template definition fails static validation — `errors[]` (each `{path, code, message}`). | Fix the layout/variables/computed; see [pdfpost-pdf-templates](../../pdfpost-pdf-templates/SKILL.md). |
| `typst_compile_error` | Typst compile diagnostics — `diagnostics[]` (not expected for tenant Scene templates). | Use Scene JSON only. |

### 429 — Rate limit / quota

| `error` | Trigger / extra | Retry? |
| --- | --- | --- |
| `rate_limit_exceeded` | Workspace RPM exceeded (60 s sliding window; `retryAfterSecs`, `limitRpm`, `billed:false`, `Retry-After`), or batch-token 60/min (`retryAfterSecs`, message "Batch upload token rate limit exceeded…") | Yes — wait `retryAfterSecs`/`Retry-After`, use backoff. Do not loop. |
| `preview_rate_limit_exceeded` | Template SVG preview > 30/hour/workspace (`retryAfterSecs`, `billed:false`) | Yes — wait for the hour window. |
| `quota_exceeded` | Monthly PDF/email quota exhausted (`metric: "pdf" \| "email"`, `upgradeUrl`, `billed:false`; no `retryAfterSecs`/`Retry-After`) | Not until the quota period rolls over or the plan is upgraded; check `get_workspace` and reduce usage. |

### 500 / 503 / 504 — Server and storage

| `error` | Status | Trigger / extra | Retry? |
| --- | --- | --- | --- |
| `render_failed` | `500` | Render failed upstream (`billed:false`; reservation released) | After checking template/data; use an idempotency key. |
| `render_timeout` / `render_queue_timeout` | `504` | Render timed out / render pool queue timed out (`billed:false`) | Retry with backoff and idempotency key. |
| `asset_storage_not_configured` | `503` | R2 not configured for `output:"artifact"`, batch renders, batch-token, or asset-dependent flows. Note: current constructor does **not** add `billed:false`, but no quota is consumed. | Use `output:"stream"` for sync renders, or wait for operator/R2 config. |
| `artifact_write_failed` | `503` | R2 upload or presign failed for `output:"artifact"` (`billed:false`; reservation released; no partial URL) | Retry with idempotency key or use `stream`. |
| `service_unavailable` | `503` | `POST /deliver*` when object storage for async payloads is not configured | Retry after operator configures storage. |
| `internal_error` | `500` | Unexpected API/MCP internal error | Retry with backoff; correlate `requestId`. |
| `artifact_expired` | `410` | Console artifact download after 24 h (not returned by `GET /jobs/{id}`, which uses `artifactExpired:true`) | Re-render; not an API-job error. |

### MCP-layer errors (not upstream API codes)

| Error | Surface | Meaning |
| --- | --- | --- |
| `upstream_timeout`, `upstream_network`, `upstream_aborted`, `upstream_invalid_response` | Tool `isError` | Transport failure; see table above. |
| `invalid_artifact_response` | Tool `isError` | Artifact JSON missing/malformed `downloadUrl`; retry or `output:"stream"`. |
| `internal_error` | Tool `isError` or HTTP 500 | Unexpected MCP server failure. |
| `unauthorized` | HTTP 401 (before JSON-RPC) | Missing/malformed key on the MCP request; + `WWW-Authenticate`. |
| `forbidden_origin` | HTTP 403 | Browser `Origin` not allowlisted. |
| `method_not_allowed` | HTTP 405 | `GET`/`DELETE` on `/api/mcp`; no SSE/session. |
| `configuration_error` | HTTP 500 | MCP server env misconfigured (e.g. invalid `PDFPOST_API_BASE_URL`). |
| `not_found` | HTTP 404 | Unknown MCP path (e.g. `/api/artifacts/...`). |
| `http_400` / `http_413` / `http_415` / `http_422` | Tool `isError` | Upstream Axum extractor rejected the request (malformed JSON, body over ~2 MiB, wrong content type, missing/wrong-type field). `message` is the upstream plain-text message; no `hint`. |

## Idempotency semantics

`Idempotency-Key` (HTTP header, 1..=128 chars) / `idempotencyKey` (MCP arg) is supported on exactly four endpoints:

| Endpoint | Hash inputs (what must match on replay) | Replay effect |
| --- | --- | --- |
| `POST /render` (`stream`) | `templateId`, `versionId`, `batchToken`, `filename`, `data` (legacy hash; `output` omitted, so default and explicit `stream` match) | `200 application/pdf` + `X-Idempotent-Replay: true`; `X-Billed-Pdf: 0`; cached PDF from R2 or deterministic re-render if the cache object is gone. |
| `POST /render` (`artifact`) | Same + `"output":"artifact"` | `200` artifact JSON with `billedPdf: 0`, `idempotentReplay: true`, **fresh** 15-min `downloadUrl`; if the artifact is gone it re-renders/re-uploads without charging. `stream` ↔ `artifact` with one key → `409 idempotency_key_payload_mismatch`. |
| `POST /render/batch` | `templateId`, `versionId`, `batchToken`, `filename`, `filenameRule`, `data` | Original `202` body (`jobId`, ...) with `X-Idempotent-Replay: true`; no new job, no new charge. |
| `POST /deliver` / `POST /deliver/batch` | Canonical request body (`emailTemplateId`, `versionId`, `to`/`recipients`, `cc`, `replyTo`, `data`, `attachments`, `channelId`, `routingRuleId`; null/default fields serialize deterministically) | Original `202` body (same `jobId`); no re-enqueue, no new charge. No `X-Idempotent-Replay` header on delivery replays. |

Rules:

1. **Scope**: keys are scoped per `(workspace_id, endpoint, idem_key)`. Using the same key on `/render` and `/deliver` does not collide.
2. **Window**: 24 hours from claim/completion. After expiry the same key is treated as a brand-new request (new render/charge or new job). Replay is free.
3. **Same key + different payload** on the same endpoint → `409 idempotency_key_payload_mismatch` (`billed:false`). For delivery, send the identical JSON on retries: e.g. omitting `attachments` vs sending `"attachments": []` hashes differently (and means different things anyway).
4. **In-flight**: the first request claims the key with a 120-second in-progress lease. A concurrent same-key/same-payload request gets `409 idempotency_key_in_progress` (`retryAfterSecs: 2`, `billed:false`). Wait and retry, or poll your job if the first call may have succeeded. If the process crashes mid-request, the lease expires and a retry re-claims the key after ~120 s.
5. **Failures release the key**: validation, quota, routing, render, and billing failures call `lease.release()`, so a corrected/retried request can reuse the same key (no key poisoning). A request that completed (even with a partial-failure job) is replayed for 24 h.
6. **No key = no protection**: retrying `render`/`deliver` without a key can render twice or send duplicate email. The MCP server never auto-retries; it is your responsibility to reuse the key.
7. **Keys are not a payload cache for arbitrary endpoints**: `validate`, template reads/writes, and `get_job` ignore `Idempotency-Key`. A key >128 chars → `400 invalid_render_params` (even on deliver endpoints, which share the parser).
8. **`output` is part of the render hash only for `artifact`** (legacy stream compatibility). If you might switch modes, use a different key.

## Retry matrix — what is safe, what is billed

| Operation | Safe to retry as-is? | Billed? | Guidance |
| --- | --- | --- | --- |
| `get_workspace`, `get_overview`, `list_*`, `get_*_template`, `get_*_version`, `get_*_logs`, `get_job`, `GET /templates*`, `GET /jobs/*` | **Yes** | No | Retry with backoff on `5xx`/timeout/`429` (honor `retryAfterSecs`). Reads may still hit RPM. |
| `validate_render` / `POST /validate` | **Yes** | No (0 quota, no audit) | Safe pre-check; fix `fields[]` then retry. |
| `preview_pdf_template_version` / `POST /preview` | **Yes** (idempotent effect) | No PDF quota; consumes 30/hour; writes an audit row per call | Retry only after fixing `400`/`429`; repeated calls add logs and consume the preview budget. |
| `create_render_batch_token` | Retryable but **not idempotent** (each call creates a new batch/token + slots) | No | A retry after a timeout produces a new valid token; discard the old unused one. Rate limit 60/min. |
| `render_pdf` / `POST /render` (`stream` or `artifact`) | **Only with the same `idempotencyKey` + payload**; otherwise no | 1 PDF on new success; 0 on replay | On timeout/abort: retry with the same key (replay or one charge). Never change `output`/payload under the same key. |
| `render_pdf_batch` / `POST /render/batch` | **Only with the same `idempotencyKey` + payload** | Per successful item | On timeout: first try the same key; if you have no key, poll existing jobs before resubmitting to avoid duplicate jobs/charges. |
| `deliver_email` / `deliver_email_batch` | **Only with the same `idempotencyKey` + identical body** | Reserved at submission; charged per successful send (+ PDFs per attachment) | Retrying without a key can send **duplicate email**. After an abort, check `get_job`/logs before re-sending. |
| `create_pdf_template` / `create_email_template` | **No** — retry can create a duplicate template | No quota, but `maxPdfTemplates` applies (Free 10) | After timeout/abort, list templates (`status=all`) to see whether it landed; retry only if absent. |
| `create_pdf_template_version` / `create_email_template_version` | **No** — retry can create a duplicate draft | No quota | A second attempt when the first succeeded may hit `409 draft_already_exists`; list versions to check. |
| `update_pdf_template_draft` / `update_email_template_draft` | Repeating the same full-replacement body is safe (last write wins), but there is no idempotency key | No quota | After timeout/abort, GET the version and compare `schemaHash`/fields before retrying. Remember asymmetric omit semantics (PDF `computed` clears; email omitted fields reset). |
| `get_job` polling | **Yes** | No | Backoff; stop at `succeeded`/`partial_failed`/`failed`. Each poll re-signs a fresh 15-min URL while the ZIP is <24 h old. |
| MCP transport errors | Per operation | Depends on operation | `upstream_timeout`/`upstream_network`/`upstream_invalid_response` are marked `retryable: true`; `upstream_aborted` is `retryable: false`. Apply the operation's idempotency rules, not just the flag. |

## 429, Retry-After, and rate-limit headers

- Workspace RPM (Free 20 / Pro 45 / Business 90) uses a 60-second sliding window per workspace; preview uses 30/hour/workspace; batch-token uses 60/min/workspace.
- Every data-plane response includes `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset` (seconds until reset). `pending`/`retry` should use `retryAfterSecs` when present, else wait for reset.
- On `429 rate_limit_exceeded` (RPM): body has `retryAfterSecs`, `limitRpm`, `billed: false`; header `Retry-After` = seconds (min 1).
- On `429 preview_rate_limit_exceeded`: `retryAfterSecs`, `billed: false`, `Retry-After`.
- On batch-token `429`: `retryAfterSecs`, `Retry-After` (message "Batch upload token rate limit exceeded…"); no `limitRpm`/`billed`.
- On `429 quota_exceeded`: `metric`, `upgradeUrl`, `billed: false`; **no** `retryAfterSecs`/`Retry-After` — waiting won't help until the quota period rolls over or the plan is upgraded.
- MCP surfaces `retryAfterSecs` in `structuredContent`/`_meta.pdfpost` and (for API 429s) the `rateLimit` snapshot; the hint says how long to wait. Retry only after that delay, with jittered exponential backoff. Do not retry a `429` in a tight loop.
- `Retry-After` parsing supports both integer seconds and an HTTP-date (the MCP client accepts either).

## Artifact URL safety

| Item | Rule |
| --- | --- |
| Sync `output:"artifact"` | `downloadUrl` = R2 presigned GET valid **900 s**; object lives **24 h** (`artifactExpiresAt`). No API key is required to fetch it. |
| Batch render ZIP | Object lives **24 h**; each `get_job` call re-signs a fresh **900 s** URL (`downloadUrlExpiresInSecs: 900`). After 24 h: `downloadUrl: null`, `artifactExpired: true` (HTTP 200). |
| MCP artifact result | `structuredContent.downloadUrl` + `resource_link.uri` are the same upstream R2 URL. The `text` block also includes it. MCP stores/proxies nothing; no `/api/artifacts` route exists. |
| Treat as secrets | Presigned URLs are bearer capabilities: anyone with the URL can download until expiry. Do not log, post, commit, or forward them; do not put them in error reports. Fetch promptly and hand only the file to the user. |
| Expiry / loss | If an artifact is gone within the 24 h idempotency window, a replay of `/render` with the same key re-renders and re-uploads without charging (`billedPdf: 0`, `idempotentReplay: true`). After 24 h, a new request renders and charges again. For batch jobs, an expired ZIP requires a new batch. |
| Failure modes | `output:"artifact"`: R2 unconfigured → `503 asset_storage_not_configured` (checked before validation; no charge); upload/presign failure → `503 artifact_write_failed` (`billed:false`, reservation released); never returns a partial URL. Batch render/batch-token/deliver payload storage unconfigured → `503 asset_storage_not_configured` / `503 service_unavailable`. |
| Do not fabricate | Never construct or modify R2 URLs, never assume `/api/artifacts/<id>` exists, never expect `savePath`/local server files. Save the bytes yourself from the streamed PDF or fetch the presigned URL to your own workspace. |

## Practical self-correction flows

1. **`401 unauthorized` on MCP** — confirm you send `Authorization: Bearer ppk_...` with a 47-char key and no whitespace. DSH: `expandTemplates: true` must be present; Cursor/Windsurf: `${env:PDFPOST_API_KEY}` must be set before the client starts (unset expands to empty); Codex: `bearer_token_env_var` must exist in the process env; Claude Code: `$PDFPOST_API_KEY` must be set before `claude mcp add`. Do not paste a key into chat to "test" it.
2. **`403 insufficient_scope`** — read `requiredScope` from the error (or `"render or templates:read"` for validate). Tell the user which scope to add in **Settings → API Keys**, or use a key that has it. Do not retry the same request with the same key.
3. **`403 plan_email_not_supported`** — email template endpoints and delivery require Pro/Business; Free cannot create an `email`-scoped key. Stop retrying; explain the plan requirement or switch to PDF-only work.
4. **`400 template_disabled` / `400 template_version_not_published`** — confirm via `list_pdf_templates` (`status=all`) + `get_pdf_template`: the template must be `status:"enabled"` with an `activeVersionId`. If it is a draft/unlaunched/disabled, hand off to the human to publish/enable in the console; ask them to confirm, then retry. Omit `versionId` unless you intentionally pin a published version.
5. **`409 draft_already_exists`** — fetch `list_*_versions`/`get_*_template`: use `draftVersionId` and `update_*_draft` on that version instead of creating another. Only a human can publish/delete the existing draft in the console. `409 template_version_not_draft` means you are trying to `PUT` an active/published version — create a new draft version first.
6. **`422 schema_validation_failed`** — use `fields[]` (`path`, `code`, `error`) to fix `data`, then run `validate_render` (free) before re-rendering. If instead you get a **plain-text `422`** (or MCP `http_422`) with no `error` code, the JSON body itself is malformed for the endpoint (missing required field or wrong type) — fix the request shape, not `data`. For email, remember `data` must satisfy the **merged** schema (email variables + attachment variables; `dataPath` namespaces). Do not guess field names from the template layout; read `inputSchema`.
7. **`409 idempotency_key_payload_mismatch`** — you reused a key with a changed payload (or switched `stream` ↔ `artifact` for `/render`). If the original request was intentional, replay it with the exact original payload to recover the original result; for a genuinely new request, generate a new key. `409 idempotency_key_in_progress` → wait ~2 s and retry, or poll the job if the first call may have completed.
8. **`429 rate_limit_exceeded` / `preview_rate_limit_exceeded`** — wait `retryAfterSecs` (or `Retry-After`) with backoff before retrying; batch your calls and use `limit`/pagination; remember preview is 30/hour. If `quota_exceeded`, check `get_workspace` quota (`pdfRemaining`/`emailRemaining`) and `metric`; reduce scope or upgrade — do not retry until the period resets.
9. **`503 asset_storage_not_configured` / `artifact_write_failed`** — no quota was charged (release/rollback occurred). Use `output:"stream"` for sync renders, or retry with an idempotency key once storage is available. For batch renders/deliveries, wait for the operator to fix R2; `503 service_unavailable` on deliver means payload storage is unconfigured.
10. **`413` / `http_413` (request body too large)** — the current API body limit is Axum's ~2 MiB default even though docs say batch body ≤ 32 MiB. Split the batch/recipients or reduce `data`; MCP's 36 MiB transport limit does not raise the upstream limit. No quota was charged.
11. **`upstream_timeout` / `upstream_network` / `upstream_aborted`** — timeout/network are retryable: back off, and for billed calls retry with the **same** `idempotencyKey` and payload; for large renders raise `PDFPOST_MCP_UPSTREAM_TIMEOUT_MS` (≤600000) and the client tool timeout. On `upstream_aborted`, the call may have reached PDFPost: for `deliver*`/`render*batch`, check `get_job`/logs before resubmitting; for sync render, replay with the same key.
12. **`404`** — re-list templates/jobs and confirm the ID belongs to this workspace; if the path is a publish/delete/artifact/console route, it is expected to be absent on `/api/v1/*` — ask the human to use the console. For `GET /email-templates/{id}?versionId=` a foreign `versionId` returns `404`.
13. **MCP `403 forbidden_origin` / `405`** — use a CLI/harness client (no `Origin`) or have the operator allowlist the origin (`PDFPOST_MCP_CORS_ORIGINS`). `405` on `GET`/`DELETE` is expected (no SSE, stateless sessions); check the client uses Streamable HTTP (`type: "http"` / `streamableHttp`) and not SSE/stdio.

## Sources

- `pdfpost-api/src/error.rs` — every error constructor, HTTP status, code, extra fields, and `Retry-After` header emission; `src/error.rs::into_response_with_request_id`.
- `pdfpost-api/src/pdf_render.rs` — `IdempotencyLease`, `claim_idempotency_key`, `idempotency_key_payload_mismatch` / `_in_progress`, `MAX_FILENAME_RULE_CHARS`, `IDEMPOTENCY_TTL_HOURS`, `ARTIFACT_DOWNLOAD_PRESIGN_SECS`, `SYNC_ARTIFACT_TTL_SECS`, `extract_job_errors`, `build_sync_pdf_response`, `build_sync_artifact_response`.
- `pdfpost-api/src/pdf_templates/data_plane.rs` — render/batch idempotency, quota settle/release, artifact upload failure handling, job loader, `pollUrl`/`statusUrl`, artifact expiry, rate limits; `src/email_templates/data_plane.rs` — deliver/batch idempotency and 202 bodies; `src/templates.rs` — `validate_*` helpers.
- `pdfpost-api/src/quota_engine.rs` — reserve/commit/release, `quota_exceeded` metric selection; `src/api_keys.rs` — auth pipeline order; `src/pdf_templates/render_batch_tokens.rs` — batch-token errors/rate limit.
- `architecture/apis/open_api.md` §1.1, §1.3, §7–§9; `architecture/apis/pdf_template.md` §9; `architecture/apis/email_template.md` §6; `architecture/designs/pdf_render_jobs.md` (idempotency/artifact flow).
- `pdfpost-mcp/src/lib/mcp/result.ts` — hint table, `apiErrorResult`, `transportErrorResult`, `toolErrorResult`; `src/lib/mcp/api-client.ts` — error/meta parsing, no retry; `src/lib/mcp/tools/render-result.ts` — `invalid_artifact_response`; `src/lib/mcp/instructions.ts`.
- `pdfpost-mcp/tests/tools.test.ts`, `tests/api-client.test.ts`, `scripts/e2e-http.mjs` — error mapping and stream/artifact behavior.
