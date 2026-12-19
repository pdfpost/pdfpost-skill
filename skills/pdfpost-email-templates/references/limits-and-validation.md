# Email limits, validation stages, and errors

**When to read this:** you need to check a plan, quota, rate limit, retention window, or numeric cap for email templates/delivery; you want to know *where* a rule is enforced (draft save vs publish vs submission vs worker); or you received an error code and need the cause and fix.

Numbers below are verified against `pdfpost-api/config/plans.toml` and implementation code. Cross-cutting plan/limit tables live in [../pdfpost-api/references/limits-and-plans.md](../../pdfpost-api/references/limits-and-plans.md); this file covers the email domain in detail.

## 1. Plans and entitlements

`pdfpost-api/config/plans.toml` defines only `free`, `pro`, and `business` (there is no `scale` plan in the current configuration, even though some MCP descriptions and older docs mention one).

| Entitlement | Free | Pro | Business |
| --- | ---: | ---: | ---: |
| `pdf_monthly_limit` | 1,000 | 100,000 | 1,000,000 |
| `email_monthly_limit` | 0 | 100,000 | 1,000,000 |
| `allow_email_delivery` | false | true | true |
| `allow_custom_domain` | false | true | true |
| `max_mail_channels` | 0 | 3 | 100 |
| `max_batch_size` (email recipients / render records) | 10 | 100 | 200 |
| `log_retention_days` | 7 | 30 | 90 |
| `rate_limit_rpm` (workspace data-plane RPM) | 20 | 45 | 90 |
| `max_pdf_templates` | 10 | not set (no cap) | not set (no cap) |
| `max_members` | 10 | 100 | 1,000 |

Workspace/account limits in the same file: `max_active_api_keys = 50`, `max_mail_routing_rules = 50`, `max_workspaces_per_user = 10`, `max_owned_free_workspaces = 1`.

Email-specific plan gating:

- Every `/api/v1/email-templates*` and `/api/v1/deliver*` endpoint requires `allow_email_delivery = true`; Free → `403 plan_email_not_supported` (`upgradeUrl: "/app/billing"`), including on email-template read endpoints. Console `test-deliver` also requires Pro+. Delivery-job polling (`GET /api/v1/jobs/{jobId}`) is the exception: it authenticates with `render` **or** `email` and then enforces the scope matching the job type, but does not re-check `allow_email_delivery` — an email-scoped key on a downgraded Free workspace can still poll an existing delivery job.
- Creating an API key with the `email` scope on Free → `403 plan_email_not_supported`. An email-scoped key created while on Pro/Business is kept after a downgrade to Free, but every email endpoint re-checks the current workspace plan and returns `403 plan_email_not_supported` while the workspace is Free.
- There is no `email_template` count quota in `plans.toml` or the email module (no cap analogous to `max_pdf_templates`).
- Mail channel count is enforced on channel creation (`403 mail_channel_quota_exceeded`, `channelLimit`) and on re-enabling `plan_downgraded` channels. On Business → Pro downgrade, excess channels are paused with `pausedReason: "plan_downgraded"`; Pro/Business → Free pauses all channels with a 30-day credential-purge grace period. Channel configuration is console-only.

## 2. Email template and content limits

| Item | Limit | Where enforced |
| --- | --- | --- |
| `name` | 1..=80 chars after trim | Create (and console `PATCH`) |
| `description` | ≤ 500 chars after trim | Create (and console `PATCH`) |
| `changelog` | ≤ 500 chars after trim | Create, `PUT`, `POST /versions` |
| `subject` | ≤ 500 chars after trim; no `\r`, `\n`, `\0`; interpolation closed | Create, `PUT`, `POST /versions`; rendered subject sanitized/truncated to 500 |
| `bodyFormat` | `html` \| `text` \| `markdown` (default `html`) | Create, `PUT`, `POST /versions` |
| `bodyContent` | ≤ 512 KiB (524,288 UTF-8 bytes) | Create, `PUT`, `POST /versions` |
| `sampleData` | JSON object; serialized ≤ 512 KiB | Create, `PUT`, `POST /versions`; not checked against the merged schema |
| Email variables | Type `string`/`number`/`boolean`/`date`/`enum`; dotted keys 1..=4 segments `[A-Za-z_][A-Za-z0-9_]*`; reserved `__proto__`/`constructor`/`prototype` rejected; `enum` must have non-empty `values` | Create, `PUT`, `POST /versions`, console publish, deliver (compile) |
| Attachment slots | 0..=10 (`slotIndex` 0..=9); `pdfTemplateId` required | Create, `PUT`, `POST /versions`, deliver override |
| `filenameRule` | 1..=240 chars after trim; no `\r`, `\n`, `\0`; interpolation closed; rendered+sanitized filename ≤ 180 chars including `.pdf`; fallback `document.pdf` | Save/override (1..=240); render time (sanitize) |
| `dataPath` | Optional; 1..=4 dotted segments, each `[A-Za-z_][A-Za-z0-9_]*`; reserved words rejected | Save/override |
| Pinned `pdfVersionId` | Must belong to the PDF template and be `active` or `published` | Save, publish, deliver override/default resolution, worker |
| Attachments per message | ≤ 10 | Save, override, deliver |
| Rendered attachment bytes | ≤ 18 MiB (18,874,368 bytes) total per message | Worker; `test-deliver` send |
| Attachment PDF pages | ≤ 100 pages per attachment in async delivery; ≤ 50 pages in console `test-deliver` send | Worker / `test-deliver` (`page_limit_exceeded`) |
| Version list | ≤ 25 items per request (hard cap, no cursor) | `GET /versions` |
| Template logs | ≤ 100 rows per request (v1); clipped by plan retention | v1 logs endpoint |
| Email template list | `limit` default 20, clamped 1..=100; `status` default `enabled` | v1 list |
| Template detail metrics window | 30 days (`metrics30d`); `emailDeltaPct` compares with the previous 30 days | v1 detail |
| `data` payload | Must be a JSON object; closed schema validation | Deliver submission |
| Batch deliver payload | Documented contract: stored payload ≤ 32 MiB (worker read cap `MAX_DELIVER_PAYLOAD_BYTES`); MCP request body cap 36 MiB (`PDFPOST_MCP_MAX_BODY_BYTES`, default 37,748,736 bytes). **Current HTTP reality:** the API router does not raise Axum's default 2 MiB JSON body limit (2,097,152 bytes), so raw JSON request bodies above ~2 MiB are rejected with `413` before the handler. Keep JSON request bodies under 2 MiB; the 32 MiB figure applies to the stored payload/worker path. | Worker / MCP / Axum |
| Job error list | ≤ 100 errors returned; `totalErrors` reflects all failed items | Job view |
| Batch validation field errors | ≤ 50 entries in `fields[]` | Batch submission |
| Temporary batch payload object | Private R2 object `payloads/temp/{workspace_id}/{job_id}.json`; 1-day object TTL; deleted after the job completes | Worker/API infra |

## 3. Delivery and routing limits

| Item | Limit / rule | Error |
| --- | --- | --- |
| `to` | Exactly one valid address per message | `400 invalid_mail_channel_params` |
| `cc` | ≤ 10 unique addresses after case-insensitive de-dupe; `to + cc` ≤ 11 | `400 recipient_limit_exceeded` (`maxCc: 10`) |
| Batch recipients | 1..=`max_batch_size` (Pro 100, Business 200; Free blocked) | `400 batch_limit_exceeded` (`maxBatchSize`), empty `400 invalid_template_params` |
| `channelId` + `routingRuleId` | Mutually exclusive | `400 invalid_deliver_routing` |
| Version | Active by default; explicit `versionId` must belong and be `active`/`published` | `404 not_found` / `400 invalid_template_params` (draft) |
| Template | `enabled = true` with active version | `400 email_template_disabled` |
| Attachment PDF | Enabled workspace template + active version (and valid pin) | `400 attachment_pdf_not_published` |
| Routing rules | ≤ 50 per workspace; `random_pool` ≥ 2 channels; `single` exactly 1 | `409 routing_rule_limit_exceeded` / `400 invalid_routing_rule_params` |
| Mail channels | Free blocked by plan gate; Pro 3 / Business 100 | `403 mail_channel_quota_exceeded` (`channelLimit`) |
| Channel deletion | Blocked while referenced by any non-deleted routing rule or email template | `409 mail_channel_in_use` |
| Rule deletion | Blocked while referenced by any non-deleted email template | `409 routing_rule_in_use` |
| Error / audit retention | Plan `log_retention_days` (Free 7 / Pro 30 / Business 90) | Logs clipped to window |
| Webhook correlation window | 7 days for `audit_logs` lookup | Older events return `not_found_ignored` |
| Circuit breaker | Only `managed_domain`; 7-day attempted ≥ 20 and bounce rate > 3%, or complaints ≥ 2 | Channel disabled, `paused_reason: bounce_circuit_breaker`; re-enable returns `400 mail_channel_circuit_broken` |
| Idempotency-Key | ≤ 128 chars; 24 h replay; same key requires identical payload | `400 invalid_render_params` (length), `409 idempotency_key_payload_mismatch`, `409 idempotency_key_in_progress` |

## 4. Rate limits and retention

| Scope | Limit | Error / notes |
| --- | --- | --- |
| Workspace data-plane RPM (all `/api/v1/*` endpoints, including job polls and template reads) | Free 20 / Pro 45 / Business 90 per 60 s sliding window | `429 rate_limit_exceeded` with `retryAfterSecs`, `limitRpm`, `billed: false`, `Retry-After` header; `X-RateLimit-*` headers on responses |
| Console `test-deliver` preview | 60 / minute / workspace | `429 preview_rate_limit_exceeded` (`retryAfterSecs`, `billed: false`) |
| Console `test-deliver` send | 30 / hour / workspace | `429 preview_rate_limit_exceeded` (same error code; the message mentions 30/hour) |
| Console version diff | 60 / minute / workspace | `429 rate_limit_exceeded` |
| Console channel test email | 10 / hour / workspace and 3 / minute / channel | `429 mail_test_rate_limit_exceeded` |
| Console DNS verification | 10 / minute / channel | `429 dns_verify_rate_limit_exceeded` |
| Console mail configuration writes | 20 / minute / workspace | `429 rate_limit_exceeded` |
| Template logs | ≤ 100 rows per v1 request; retention Free 7 / Pro 30 / Business 90 days | `retentionDays` returned |
| Version history | ≤ 25 most recent versions returned | `limit: 25` in response |
| Idempotency records | 24 hours | Replay is free |
| Job errors | 100 max in response | `totalErrors` may be larger |

## 5. Quota semantics

- Quota is tracked per monthly workspace period with two-phase reserve → commit/release.
- Successful delivery commits `(pdf: attachments_count, email: 1)` per sent message. Batch reserves `(M × N, M)` and settles `(K × N, K)` for `K` sent recipients, releasing the rest.
- Any synchronous failure before provider acceptance (validation, render, size, route, recipient rejection) releases the reservation: `billed = {pdf: 0, email: 0}`.
- A `250 OK` commits the charge. A later hard bounce or complaint does **not** refund email or PDF quota.
- `test-deliver` (preview and send), console previews, and idempotent replays consume 0 quota. `test-deliver` audit rows and usage facts are `billed = false` and excluded from bounce-circuit computation.
- Insufficient quota at submission → `429 quota_exceeded` with `metric: "email"` when email quota is insufficient (including any delivery that needs an email), otherwise `"pdf"`, plus `upgradeUrl` and `billed: false`. Batch requires enough for the whole batch.

## 6. Validation stages

| Stage | What is checked | What is **not** checked here |
| --- | --- | --- |
| Request-shape (all JSON endpoints) | JSON syntax, `Content-Type: application/json`, required body fields present and correctly typed, body within Axum's 2 MiB default limit | Anything past this table (handled by the handler) |
| Create template (`POST /api/v1/email-templates`) | Plan gate; name/description; subject; bodyFormat; bodyContent byte size; interpolation; variable schema; slot normalization; sampleData object + size; changelog; routing binding existence/ownership; PDF enabled + active + pin; merged-schema compile; conflict | `sampleData` vs merged schema; channel health; email addresses |
| Draft update (`PUT .../versions/{id}`) | Same content checks (subject/bodyFormat/bodyContent/variables required; omitted optional reset); plan gate; PDF resolution (revalidated); merged-schema compile/conflict; draft status | `sampleData` vs schema; channel health |
| Draft create (`POST .../versions`) | Direct mode: same as update; clone mode: source not draft, source belongs to template, dropped invalid attachments, variables parsed leniently | Clone mode does not compile the merged schema; publish/PUT will |
| Console publish | Draft status; RBAC; routing binding present and valid (`email_template_routing_required`); PDF enabled/active/pin; merged-schema compile/conflict; version promotion; first publish auto-enables | Channel health (binding existence only); email data/delivery readiness |
| Deliver submission (`POST /api/v1/deliver*`) | Key scope + plan + workspace RPM; idempotency; email addresses; template enabled + active version; explicit version active/published; route preflight (exclusion + health); attachment override/default validation; merged-schema compile; `data` validation; object storage; quota reservation | PDF render page limits/bytes/image refs (worker); actual deliverability/bounces |
| Worker execution | Template still enabled/active; version not draft; PDF gates and referenced workspace assets; per-recipient render (page cap, 18 MiB, image policy); route preflight (with managed-domain filter); send + failover; settlement | — |
| Webhook | Provider signature; correlation; console immunity; status/usage updates; circuit breaker thresholds | — |

Practical consequences:

- A draft that saves successfully can still fail at console publish if the binding was removed, a PDF was disabled, or an unpinned PDF schema changed. Publish repeats the PDF/merged-schema checks.
- A delivery can pass submission and then fail in the worker (for example a template disabled right after submission, an attachment render error, or `attachments_size_exceeded`); the job report is the source of truth for the outcome.
- Template detail/list do not error on a merged-schema conflict; they fall back to empty `variables`/`inputSchema` (`[]` / `{}`). Delivery and publish do error (`400 variable_schema_conflict`). Always check `inputSchema` is populated before building `data`.

## 7. Error codes

Common response envelope:

```json
{
  "error": "plan_email_not_supported",
  "message": "Email delivery and the `email` API key scope require Pro or Business plan.",
  "requestId": "01936a8b-7c4d-7e2f-8a1b-3c4d5e6f7a8b",
  "upgradeUrl": "/app/billing"
}
```

### 7.1 Auth, plan, limits

| HTTP | `error` | Cause | Fix / extras |
| ---: | --- | --- | --- |
| 401 | `unauthorized`, `invalid_api_key`, `api_key_revoked`, `api_key_expired` | Missing/malformed bearer, unknown key, revoked key or deleted workspace, expired key | Use a valid active key from the console; never paste keys into chat |
| 403 | `insufficient_scope` | Key lacks endpoint scope | Add the scope named in `requiredScope` (`templates:read`, `templates:write`, `email`, `logs:read`) |
| 403 | `plan_email_not_supported` | Free workspace calls an email endpoint, or tries to create an email-scoped key | Upgrade to Pro/Business (`upgradeUrl`) |
| 403 | `forbidden` | Console RBAC only (not API keys) | Owner/Admin required for some console actions |
| 429 | `rate_limit_exceeded` | Workspace RPM exceeded | Wait `retryAfterSecs`/`Retry-After`; back off (`limitRpm`, `billed: false`) |
| 429 | `quota_exceeded` | Monthly PDF or email quota insufficient | Wait for renewal, reduce attachments/recipients, or upgrade (`metric`, `upgradeUrl`, `billed: false`) |
| 429 | `preview_rate_limit_exceeded` | Console `test-deliver` preview (60/min) or send (30/h) exceeded | Wait `retryAfterSecs`; not emitted by API/MCP delivery (`billed: false`) |

### 7.2 Template, schema, and draft errors

| HTTP | `error` | Cause | Fix / extras |
| ---: | --- | --- | --- |
| 400 | `invalid_template_params` | Any content/parameter validation failure: name/description/subject/bodyFormat/bodyContent/sampleData/changelog size; unclosed `{{` or `{{{` in html/markdown; invalid variable spec or key; `image`/`array`/`object` email variable; invalid slot (`filenameRule` length/control chars, bad `dataPath`, > 10 slots); invalid routing binding; invalid `status` filter; explicit draft `versionId` on delivery; missing content and no source on draft create | Read the `message`; fix the named field. `billed: false` on delivery paths |
| 400 | `invalid_mail_channel_params` | Invalid email address in `to`/`cc`/`replyTo` on delivery/batch (or console channel config) | Fix the address; message names the field (for example "Invalid `to` email address.") |
| 400 | `invalid_render_params` | Shared parser error: `Idempotency-Key` longer than 128 chars (also render params) | Use a ≤ 128-char key |
| 400 | `variable_schema_conflict` | Email and/or attachment variables collide at the same path with incompatible type, bounds, enum, array items, or namespace structure | Rename the variable or add `dataPath` to isolate the attachment. `path`, `sources[]`, `billed: false` |
| 400 | `attachment_pdf_not_published` | Attached PDF template missing/deleted/disabled/no active version, or pinned/requested PDF version missing, not owned, or `draft` | Enable and publish the PDF template; pin an `active`/`published` version; refresh the PDF list. `billed: false` |
| 400 | `recipient_limit_exceeded` | More than 10 unique `cc` addresses (or `to + cc` > 11) | Reduce cc or use batch delivery (`maxCc: 10`, `billed: false`) |
| 400 | `batch_limit_exceeded` | `recipients` exceeds plan `max_batch_size` | Split the batch or upgrade (`maxBatchSize`, `billed: false`) |
| 400 | `email_template_disabled` | Target template is unlaunched or disabled | Publish in the console and enable; check `enabled`/`activeVersionId` (`billed: false`) |
| 400 | `email_template_has_no_active_version` | Console `enable` attempted before any publish; fallback in delivery resolution | Publish a version first (console) |
| 400 | `email_template_routing_required` | Console publish without a channel/rule binding, or clearing the binding of a template that already has an active version | Bind a channel or routing rule in the console first |
| 400 | `invalid_deliver_routing` | Both `channelId` and `routingRuleId` provided | Pass exactly one, or omit both to use the template binding |
| 400 | `mail_channel_not_configured` | No binding for delivery; explicit channel/rule not found/deleted; rule has no channels | Bind/select a valid resource in the console; check ids |
| 400 | `mail_channel_disabled` | Target channel disabled or all rule channels unhealthy; worker-managed-domain filter | Enable a healthy channel, adjust the rule, or use a BYO channel (`pausedReason` when known) |
| 400 | `mail_channel_dns_not_verified` | `managed_domain` channel has not verified SPF+DKIM | Run console DNS verification; or use a BYO channel |
| 400 | `mail_channel_circuit_broken` | Console `PATCH` trying to re-enable a channel paused by the bounce/complaint circuit breaker | Only platform support can clear a circuit-broken channel; use another channel |
| 404 | `not_found` | Template/version/job missing or belongs to another workspace | Re-list resources; check ids |
| 409 | `draft_already_exists` | Creating a draft when one exists, or cloning/create-draft from a draft source | Update the existing draft, or ask the console to publish/delete it |
| 409 | `template_version_not_draft` | `PUT` on a non-draft version, or console publish on non-draft | Target the draft version; create a new draft version first |
| 409 | `cannot_delete_only_draft` | Console delete of the only draft | Delete the template instead |
| 409 | `email_template_must_be_disabled` | Console delete while enabled | Disable first |
| 409 | `idempotency_key_payload_mismatch` | Same `Idempotency-Key` reused with a different payload | Reuse the identical payload or generate a new key (`billed: false`) |
| 409 | `idempotency_key_in_progress` | Same key currently in progress | Retry after `retryAfterSecs` (2) (`billed: false`) |
| 422 | `schema_validation_failed` | Delivery `data` (or batch recipient `data`/`to`) fails merged schema validation | Fix `fields[]` paths/codes and retry; whole batch rejected, 0 quota (`billed: false`; `fields[]` ≤ 50, each with `path`/`code`/`message`, `index` for batch) |
| 503 | `service_unavailable` | Object storage not configured for temporary delivery payloads (submission); or webhook queue unavailable (provider callbacks only) | Retry after infrastructure is configured; not a payload problem |

### 7.3 Job-level and per-recipient error codes

These appear in `GET /api/v1/jobs/{jobId}` → `errors[]` (`errorCode`) and/or audit logs, not as the HTTP response to delivery submission:

| `errorCode` | Cause | Billed? |
| --- | --- | --- |
| `email_template_disabled` | Template disabled/no active version by the time the worker ran | No (reservation released) |
| `not_found` | Template deleted before worker execution | No |
| `invalid_template_params` | Version missing/draft, or corrupt stored payload | No |
| `attachment_pdf_not_published` | Attachment PDF disabled/deleted or pinned version no longer published | No |
| `attachments_size_exceeded` | Rendered PDFs exceed 18 MiB (`18,874,368` bytes) | No |
| `page_limit_exceeded` | An attachment rendered more than 100 pages (async delivery); console test-send uses a 50-page cap and returns this as an HTTP error instead | No |
| `temp_asset_protocol_forbidden` / `asset_not_found` | Attachment uses a dynamic image value not supported on the email path (see [template-json.md](template-json.md) §6.5) | No |
| `render_failed`, `render_timeout`, `render_queue_timeout`, `template_schema_invalid`, `schema_validation_failed` | Attachment PDF render/validation problem | No |
| `mail_channel_disabled`, `mail_channel_dns_not_verified`, `mail_channel_not_configured` | Route became unavailable or no supported BYO channel | No |
| `smtp_recipient_rejected` | Synchronous recipient rejection (SMTP 550/551/553, Resend invalid recipient) | No; no failover |
| `mail_payload_too_large` | Upstream 552/413 payload rejection | No; no failover |
| `worker_max_retries_exceeded` | Transient failures exhausted retries; job force-converged | Only already-sent items are billed |
| `job_watchdog_timeout` | Job idle for more than 60 minutes; the watchdog force-converged it (re-arms jobs idle 15–60 min first) | Only already-sent items are billed |
| `smtp_hard_bounce` | Later webhook hard bounce after `250 OK` (audit `errorCode` / item `delivery_status`, not a synchronous failure) | **Yes — not refunded** |

### 7.4 Raw HTTP request-shape errors (before handler validation)

Handlers take `Json<T>` directly; Axum's extractor rejections are **plain-text** responses, not the JSON error envelope. They are not domain error codes:

| Condition | HTTP | Body |
| --- | ---: | --- |
| Missing or non-JSON `Content-Type` on an endpoint with a required JSON body | `415` | `Expected request with Content-Type: application/json` |
| Malformed JSON (or empty body with `Content-Type: application/json`) | `400` | `Failed to parse the request body as JSON` |
| Valid JSON that does not deserialize: missing required field or wrong type (for example `name` omitted on create; `subject`/`bodyFormat`/`bodyContent`/`variables` omitted on `PUT`; a slot without `filenameRule`; `emailTemplateId` or `to` omitted on deliver; `cc: null`; `recipients: null`; `attachments: null` on a draft `PUT`) | `422` | `Failed to deserialize the JSON body into the target type: …` (includes the serde field path) |
| Request body larger than Axum's default 2 MiB limit (2,097,152 bytes) | `413` | `Failed to buffer the request body: length limit exceeded` |

Notes:

- Required-field omissions therefore surface as `422` plain text **without** an `error` code; inspect the text (it names the missing field) and fix the payload. Domain validation of present fields uses the JSON envelope and the codes in §7.1–§7.2.
- `null` is accepted for `Option` fields (`versionId`, `replyTo`, `attachments` on delivery, `channelId`, `routingRuleId`) and means omitted. `cc` (a non-optional `Vec`), `recipients`, and `attachments` on a draft `PUT` do not accept `null`; send `[]` or omit them.
- `data: null` passes the JSON layer and fails merged-schema validation as `422 schema_validation_failed` (`path: "$"`, `code: "invalid_type"`). Omit `data` or send `{}` instead.
- `POST /api/v1/email-templates/{id}/versions` accepts an optional JSON body: sending no body and no `Content-Type` is treated as an empty request (clone mode); sending `Content-Type: application/json` with an empty body is a `400` syntax error — send `{}` instead.
- The 2 MiB limit is Axum's default; the router (`pdfpost-api/src/lib.rs::build_router`) adds no `DefaultBodyLimit` override. Template `bodyContent` (≤ 512 KiB) + `sampleData` (≤ 512 KiB) + variables/attachments and deliveries with many recipients must stay under it. See the doc-vs-code note below.

## 8. Idempotency and retries

- `Idempotency-Key` (MCP `idempotencyKey`) is supported on `POST /api/v1/deliver` and `POST /api/v1/deliver/batch`, with a 24 h replay window. Replaying the same key + identical request body returns the original `202` body (and charges nothing). The hash is computed over the deserialized request struct: extra unknown fields are ignored and object key order is normalized; array order and all known field values matter.
- Same key + different payload → `409 idempotency_key_payload_mismatch`. Concurrent duplicate → `409 idempotency_key_in_progress` (`retryAfterSecs: 2`). Keys are scoped per workspace + endpoint. Maximum length 128 chars.
- Do not blindly retry a billable delivery with a new key: you may send twice. Reuse the same key and payload for retries; use a new key only for a logically new delivery.
- On 429, wait for `retryAfterSecs` / `Retry-After`. On 5xx from transport (not a domain error), retry with the same idempotency key.
- Polling `GET /api/v1/jobs/{jobId}` consumes workspace RPM; use exponential-ish backoff and avoid parallel poll storms.

## 9. Doc-vs-code notes

- **JSON body limit:** the documented batch contract and MCP configuration describe bodies up to 32 MiB (MCP request body 36 MiB), and the worker reads stored batch payloads up to `MAX_DELIVER_PAYLOAD_BYTES = 32 MiB`. However, `pdfpost-api/src/lib.rs::build_router` does not raise Axum's default 2 MiB JSON body limit (Axum 0.8.9 buffers `Json` bodies with `DEFAULT_LIMIT = 2_097_152`), so a raw JSON body over ~2 MiB is rejected with `413` at the API before any handler runs. Treat the effective HTTP JSON limit as ~2 MiB until the server adds a `DefaultBodyLimit` override; keep batch payloads compact.
- **Extractor rejections** (missing fields, wrong types, bad JSON, wrong `Content-Type`, body over limit) are plain-text Axum responses (`400`/`415`/`422`/`413`), not the JSON error envelope with an `error` code. This is easy to miss: a missing required field on `PUT` is a `422` plain-text rejection, not `400 invalid_template_params`.
- The `plans.toml` table includes `max_members`, `max_mail_channels`, `max_pdf_templates`, and `allow_custom_domain`, which are not all exposed in the `/api/v1/workspace` entitlements object (which exposes `allowEmailDelivery`, `maxPdfTemplates`, `maxBatchSize`, `rateLimitRpm`, `logRetentionDays`). Treat `plans.toml` as the source for plan limits and `get_workspace` for live entitlements/quota.
- `architecture/apis/mail_channel.md` (and `architecture/models/mail_channel.md`) state Business channel limit = 10; `plans.toml` sets `max_mail_channels = 100` for Business and the code enforces the plan value. This skill uses **100**.
- Docs/MCP descriptions mention a "Scale" plan (`max_batch_size` 1,000+); `plans.toml` contains only Free/Pro/Business.
- `architecture/apis/email_template.md` §6 lists `email_template_has_no_active_version` as a delivery error; in delivery resolution an unlaunched/disabled template returns `email_template_disabled` first. `email_template_has_no_active_version` is reachable from the console enable endpoint (and as a defensive fallback).
- The API doc lists `preview_rate_limit_exceeded` only for preview; console test-deliver `send` over-limit also returns `preview_rate_limit_exceeded` (the message text still says 30/hour).
- The API doc lists `email_template_routing_required`, `email_template_has_no_active_version`, `cannot_delete_only_draft`, and `email_template_must_be_disabled` in the module error table; these are console/control-plane paths, not Open API endpoints.
- `Idempotency-Key` length validation reuses the shared parser and returns `invalid_render_params` (not `invalid_template_params`) even on delivery endpoints.
- Address validation uses the shared `validate_email_address`, which raises `invalid_mail_channel_params`; batch `to` addresses are instead collected as `invalid_email` fields in `422 schema_validation_failed`.
- The API `GET /api/v1/email-templates/{id}` doc says merged-schema conflict returns `400 variable_schema_conflict`; current GET/list implementations swallow the compile error and return empty `variables`/`inputSchema`. Enforced paths: draft save, publish, test-deliver send, delivery.
- `architecture/apis/email_template.md` states `GET /api/v1/jobs/:jobId` needs `email` scope; the implementation authenticates with `render` **or** `email` and then enforces the scope matching the job type.

## Sources

- Plans/quotas: `pdfpost-api/config/plans.toml`; `pdfpost-api/src/config.rs`; `pdfpost-api/src/billing.rs` (downgrade channel pausing); `pdfpost-api/src/quota_engine.rs`.
- Limits/validation: `pdfpost-api/src/email_templates/{mod,schema_merger,sanitizer,templates,versions,data_plane}.rs`; `pdfpost-api/src/error.rs`; `pdfpost-api/src/pdf_templates/data_plane.rs`; `pdfpost-api/src/mail_channels.rs` (rate limit constants, channel/rule quotas, webhook); `pdfpost-api/src/mail_transport.rs` (error kinds/codes); `pdfpost-worker/src/{email_deliver,mq,metrics_rollup,config}.rs`; `pdfpost-pdf/src/{schema/mod.rs,service.rs,assets.rs}`.
- Docs: `architecture/apis/email_template.md` (§1, §5, §6), `architecture/apis/open_api.md` (§1.2–1.3, §6, §8), `architecture/apis/mail_channel.md` (§1, §5), `architecture/designs/mail_delivery_pipeline.md`, `architecture/designs/mail_routing_and_security.md`.
- Tests/types: `pdfpost-api/tests/{email_templates_and_deliver_tests,open_api_v1_integration_tests,mail_channels_integration_tests}.rs`, `pdfpost-worker/tests/worker_email_deliver_tests.rs`, `pdfpost-mcp/src/lib/mcp/tools/{email,deliver,jobs,shared}.ts`, `pdfpost-web/src/lib/email-templates/types.ts`.
