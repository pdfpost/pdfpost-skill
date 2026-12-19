# Email delivery, routing, and logs

**When to read this:** you are sending email through `POST /api/v1/deliver` or `/deliver/batch` (MCP `deliver_email`, `deliver_email_batch`), configuring attachment overrides or routing overrides, polling a delivery job, interpreting `billed` vs `deliverySummary`, understanding channels/routing rules and failover, using console test-deliver, or investigating bounces, circuit breakers, and template logs.

## 1. Prerequisites

Before any delivery:

1. Pro or Business plan (`allow_email_delivery = true`). Free → `403 plan_email_not_supported`.
2. API key with the `email` scope (and `workspace:read`, always included).
3. Email template `enabled: true` with a non-null `activeVersionId`. A draft/unlaunched/disabled template → `400 email_template_disabled`; an explicit draft `versionId` → `400 invalid_template_params`.
4. A resolvable route: either an explicit `channelId`/`routingRuleId` in the request, or a binding on the template. The route must resolve to at least one healthy channel.
5. For the current delivery worker, the resolved route must include a **BYO channel** (`byo_resend`, `byo_smtp`, `byo_ses`). `managed_domain` channels are filtered out by the worker (see §7.5).
6. `data` that validates against the merged closed schema for the target version and effective attachment slots.
7. Deployed object storage (R2) must be configured for temporary delivery payloads; otherwise `503 service_unavailable` is returned at acceptance.

Submission is **asynchronous** for both single and batch delivery: the API validates synchronously, reserves quota, writes a temporary payload object and a job, and returns `202 Accepted` + `jobId`. Poll `GET /api/v1/jobs/{jobId}` to learn the outcome.

## 2. Single delivery — `POST /api/v1/deliver`

Headers: `Authorization: Bearer ppk_...`, `Content-Type: application/json`, optional `Idempotency-Key` (≤ 128 chars, 24 h replay), optional `X-PDFPost-Source: mcp | agent | api`.

| Field | Type | Required | Rules |
| --- | --- | --- | --- |
| `emailTemplateId` | string | Yes | Non-empty; must belong to this workspace (`404` otherwise) |
| `versionId` | string \| null | No | Omitted → template `activeVersionId`. Explicit: must belong to the template and be `active` or `published`. A `draft` version → `400 invalid_template_params`; a version not belonging to the template → `404 not_found`. Published (older) versions are allowed. |
| `to` | string | Yes | Exactly one valid address (see §2.1) |
| `cc` | string[] | No | Default `[]`; each must be valid; duplicates removed case-insensitively; at most **10 unique** addresses after dedupe; total recipients (to + cc) ≤ 11. Over limit → `400 recipient_limit_exceeded` (`maxCc: 10`). |
| `replyTo` | string \| null | No | Valid address; overrides the channel's `reply_to` for this message |
| `data` | object | No | Default `{}`. Validated against the merged schema of the email variables + effective attachment slots. Must be a JSON object. |
| `attachments` | array \| null | No | Omitted/null → use the template version's default slots. `[]` → send **no** attachments. Non-empty → full override (0..=10 slots; same slot shape as the template). See §4. |
| `channelId` | string \| null | No | Explicit channel override; mutually exclusive with `routingRuleId` |
| `routingRuleId` | string \| null | No | Explicit routing-rule override; mutually exclusive with `channelId` |

Unknown fields in the body are ignored by `serde`; sending both `channelId` and `routingRuleId` (non-empty) returns `400 invalid_deliver_routing`.

### 2.1 Address validation

An address is trimmed and must be non-empty, ≤ 254 characters, contain no whitespace or control characters, and split on a single `@` into: local part 1..=64 chars; domain 1..=253 chars containing at least one `.`, not starting/ending with `.`, and without `..`. The domain is lowercased in the stored address. Invalid addresses on single delivery produce `400 invalid_mail_channel_params` with the field name in the message (for example "Invalid `to` email address."). Duplicate `cc` entries are dropped before the 10-address limit is counted.

### 2.2 Synchronous checks (before `202`)

In order, the API checks: bearer key (`401`) → required `email` scope (`403 insufficient_scope`) → plan gate (`403 plan_email_not_supported`, checked before the rate limiter) → workspace rate limit (`429`) → `Idempotency-Key` (replay or acquire) → `emailTemplateId`, `to`, `cc`, `replyTo` → template existence/enabled/active version → route preflight (mutual exclusion, target health) → attachment slots (override or default) + merged schema compile → `data` validation → object-storage availability → temporary payload write → quota preparation and atomic reservation (`N` PDFs for `N` resolved attachments, 1 email) → `batch_jobs`/`batch_job_items`/audit/outbox/idempotency writes. Failures here charge nothing. Quota shortage → `429 quota_exceeded` with `metric: "pdf" | "email"`. Once the template is resolved, a route-preflight failure, attachment-resolution failure, or merged-schema failure writes a failed audit row (`billed: false`) and a failed usage fact; earlier parameter errors (`to`/`cc`/`replyTo`, missing template, idempotency) do not.

### 2.3 Response `202 Accepted`

The actual response body is:

```json
{
  "jobId": "J8kL2mN5pQ9",
  "requestId": "01936a8b-7c4d-7e2f-8a1b-3c4d5e6f7a8b",
  "status": "queued",
  "pollUrl": "/api/v1/jobs/J8kL2mN5pQ9",
  "estimatedAttachments": 2
}
```

- `pollUrl` is relative; prepend the API origin (`https://api.pdfpost.app`). The same job is available at `GET /api/v1/jobs/{jobId}`.
- `estimatedAttachments` is the number of resolved attachment slots (0..=10) and equals the PDF quota that will be charged on success.
- `Idempotency-Key` replay returns the stored `202` JSON verbatim for 24 h when the payload hash matches; a different payload with the same key returns `409 idempotency_key_payload_mismatch`; a concurrent in-flight request with the same key returns `409 idempotency_key_in_progress` (`retryAfterSecs: 2`). See §2.4.

### 2.4 Worked example

```bash
curl -sS -X POST "https://api.pdfpost.app/api/v1/deliver" \
  -H "Authorization: Bearer $PDFPOST_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: invoice-E6fG1hI4jK9-INV-2026-0812" \
  -d @examples/delivery-request.json
```

`examples/delivery-request.json` uses the invoice template from `examples/invoice-email-with-pdf-attachment.json`, omits `attachments` (so the template's two default slots are used), and supplies `data` for both namespaced attachments. After `202`, poll:

```bash
curl -sS "https://api.pdfpost.app/api/v1/jobs/J8kL2mN5pQ9" \
  -H "Authorization: Bearer $PDFPOST_API_KEY"
```

On success, the job eventually reports `status: "succeeded"`, `completed: 1`, `failed: 0`, `billed: { "pdf": 2, "email": 1 }`, `deliverySummary` with `delivered: 1`, and single-delivery extras `messageId`, `channelId`, `routingMatchedBy`.

## 3. Batch delivery — `POST /api/v1/deliver/batch`

Headers: same as single delivery, including optional `Idempotency-Key`.

| Field | Type | Required | Rules |
| --- | --- | --- | --- |
| `emailTemplateId` | string | Yes | Same as single |
| `versionId` | string \| null | No | Same as single |
| `recipients` | array | Yes | `1..=max_batch_size` (Pro **100**, Business **200**; Free is blocked). Empty → `400 invalid_template_params`; over limit → `400 batch_limit_exceeded` (`maxBatchSize`). |
| `recipients[].to` | string | Yes | Valid address. An invalid `to` does **not** abort immediately: it is collected into the 422 `fields[]` list. |
| `recipients[].cc` | string[] | No | Same de-dupe and ≤ 10 rule as single. An invalid address or > 10 cc fails **immediately** with `400 invalid_mail_channel_params` / `400 recipient_limit_exceeded`. |
| `recipients[].replyTo` | string \| null | No | Valid address; overrides channel reply_to for that recipient |
| `recipients[].data` | object | No | Default `{}`; validated against the merged schema for **this** recipient |
| `attachments` | array \| null | No | Shared by the whole batch: omitted → template defaults; `[]` → no attachments; otherwise full override. Each recipient's `data` is validated against the merged schema for these effective slots. |
| `channelId` / `routingRuleId` | string \| null | No | Same mutual exclusion and override precedence as single |

Behavior:

- **All-or-nothing validation.** Every recipient is validated before anything is queued. Any invalid `to`, invalid address, merged-schema error, or route/attachment/template error rejects the whole batch with `0` quota. Schema/address-field errors are aggregated into `422 schema_validation_failed` with `fields[]` (up to 50 entries; each schema error carries `index`). Errors thrown immediately (`cc`/`replyTo` invalid, `recipient_limit_exceeded`, `batch_limit_exceeded`, `email_template_disabled`, `attachment_pdf_not_published`, `invalid_deliver_routing`, preflight routing failures) return their own `4xx` code.
- **Reservation**: `need_pdf = recipients × resolved attachment count`, `need_email = recipients`. If quota is insufficient → `429 quota_exceeded`.
- **Shared attachments**: the same PDF template/slot configuration renders per recipient using that recipient's `data`.
- **Queues**: batches of ≤ 50 recipients go to the small batch queue, > 50 to the large batch queue. Batch jobs respect the workspace concurrency gate (Pro 5 / Business 15; Free 2; default 30) and per-channel pacing; single deliveries on the real-time queue do not wait on that gate.
- **Per-recipient outcomes**: each recipient is one `batch_job_items` row (`chunk_index` = 0-based recipient index). A synchronous failure for one recipient fails that item and continues with the others; the job ends `partial_failed` when some succeed and some fail, `failed` when none succeed, `succeeded` when all succeed.

**Response `202 Accepted`**:

```json
{
  "jobId": "J3mN8pQ1xR6",
  "requestId": "01936a8b-7c4d-7e2f-8a1b-3c4d5e6f7a8b",
  "status": "queued",
  "total": 2,
  "pollUrl": "/api/v1/jobs/J3mN8pQ1xR6"
}
```

Worked example: [delivery-batch-request.json](../examples/delivery-batch-request.json).

## 4. Attachment override rules

An override slot uses the same input shape as a template attachment slot:

```json
{ "pdfTemplateId": "K7mN2pQ9xR4", "pdfVersionId": null, "filenameRule": "Invoice-{{invoiceNo}}.pdf", "dataPath": "invoice" }
```

| Situation | Effect |
| --- | --- |
| `attachments` omitted or `null` | Use the target email version's stored slots |
| `attachments: []` | Send the email with no PDF attachments; merged schema = email variables only |
| `attachments: [...]` (1..=10) | Replace the default slots entirely for this request |

Details that cause real bugs:

- Each override `pdfTemplateId` must be an enabled workspace PDF template with an active version; an explicit `pdfVersionId` must belong to it and be `active`/`published`; failure → `400 attachment_pdf_not_published` at submission.
- Overriding slots **recompiles the merged schema** from email variables + override slot PDF variables. `data` must satisfy that schema — default-slot attachment variables are no longer expected, and any new override attachment variables become required. For example, if the template defaults to no attachments and you override with a PDF exposing `invoiceNo`, then `data` must include it (at root or under the slot's `dataPath`).
- `filenameRule` is interpolated from **root `data`** regardless of `dataPath`, then sanitized (≤ 180 chars incl. `.pdf`, path traversal stripped). Missing variables render empty; an empty stem falls back to the PDF template name, then `document.pdf`.
- `dataPath` selects the nested object passed to that attachment's PDF render (missing path → `{}`); it does not affect subject or filename interpolation.
- Overrides are resolved at submission, so the stored payload carries the resolved `pdfVersionId`. There is no separate "clear one slot" op; pass the full intended slot list.
- Attachment rendering constraints apply: per-attachment page cap (100 pages async; 50 console test-send), ≤ 18 MiB total rendered PDF bytes (else the item/job fails with `attachments_size_exceeded` and releases its reservation), and the image policy limitation described in [template-json.md](template-json.md) §6.5 (dynamic image values in `data` are not supported on the email path).

Override example: [delivery-request-attachment-override.json](../examples/delivery-request-attachment-override.json).

## 5. Async job model

### 5.1 Job types and statuses

| `jobType` | Created by | Queue | Scope to poll |
| --- | --- | --- | --- |
| `single_deliver` | `POST /api/v1/deliver` | real-time (`pdfpost.jobs.rt.deliver`), 1 item | `email` + Pro/Business |
| `batch_deliver` | `POST /api/v1/deliver/batch` | batch small (≤ 50) / large (> 50) | `email` + Pro/Business |

Job statuses for email jobs: `queued` → `processing` → `succeeded` | `partial_failed` | `failed`. (`assembling` exists for batch render jobs and is not used for email.) A single-delivery job ends `succeeded` (sent) or `failed`; `partial_failed` is meaningful for batches.

Polling: `GET /api/v1/jobs/{jobId}` (MCP `get_job`) returns `404 not_found` for unknown/other-workspace jobs; scope is checked against the job type (a render-only key gets `403 insufficient_scope` with `requiredScope: "email"`). Each poll counts toward the workspace RPM, so use backoff (for example 1–2 s, then 5 s, then 10–30 s) rather than a tight loop. Single deliveries usually finish in seconds; batches depend on recipient count, attachment rendering, and channel pacing (see §7.6).

Worker retry behavior (useful when a job stays `processing`):

- Transient failures (transport/channel errors, transient storage/render errors) are retried with backoff: single-delivery RT ladder 2/5/15/30 s; batch small 5/20/60/180 s; batch large 10/30/90/300 s. Up to 5 business attempts per job; items already sent (`provider_message_id` written) are never re-sent on retry.
- When retries are exhausted, the job is force-converged (`worker_max_retries_exceeded`); already-sent recipients are settled and billed, remaining items are marked failed.
- A stuck-job watchdog runs every 60 s (`WORKER_WATCHDOG_INTERVAL_SECS` default 60): it re-arms `queued`/`processing` email jobs idle for 15–60 minutes, and force-converges any non-terminal email job idle for more than 60 minutes with `errorCode: "job_watchdog_timeout"`, settling only items that already have a `provider_message_id`.
- Early failures before per-recipient processing mark every item failed and release the reservation: deleted template (`not_found`), disabled/unlaunched template (`email_template_disabled`), missing/draft version (`invalid_template_params`), disabled/deleted attachment PDF (`attachment_pdf_not_published`), corrupt payload (`invalid_template_params`).
- Per-recipient failures that are definitely not retryable fail just that item: attachment render errors (for example `attachments_size_exceeded`, `temp_asset_protocol_forbidden`, `asset_not_found`, PDF schema/render errors), route preflight failures (`mail_channel_disabled`, `mail_channel_dns_not_verified`, `mail_channel_not_configured`), and recipient rejection/large payload (`smtp_recipient_rejected`, `mail_payload_too_large`).

### 5.2 Job response (`GET /api/v1/jobs/{jobId}`)

Email jobs return (`outputFormat: "email"`, `inputFormat: "json"`):

| Field | Notes |
| --- | --- |
| `jobId`, `requestId`, `jobType`, `status`, `total`, `completed`, `failed`, `progressPct` | `progressPct = floor((completed + failed) × 100 / total)`, clamped 0..100 |
| `versionId` | The email template version actually delivered |
| `emailTemplateId`, `emailTemplateName` | Present for email jobs (omitted when null) |
| `deliverySummary` | `{queued, sending, delivered, bounced, complained, failed}` computed live from items (omitted for render jobs) |
| `messageId`, `channelId`, `routingMatchedBy` | Present when known: for `single_deliver` from the item/audit record; for batch jobs these are omitted |
| `billed` | `{pdf, email}` committed counts from the quota reservation — `0` while the job is still in flight or failed; final values after settlement |
| `totalErrors`, `errors[]` | `totalErrors` counts failed items (or the stored total); `errors[]` is capped at 100 entries of `{index, errorCode, message, sourceRow?}` |
| `startedAt`, `finishedAt`, `createdAt`, `updatedAt` | Timestamps |
| `templateId`, `templateName`, `sourceFilename`, `filenameRule` | Null for email jobs |
| `downloadUrl`, `artifactBytes`, `artifactExpiresAt`, `artifactExpired`, `downloadUrlExpiresInSecs`, `downloadFilename` | Artifact fields irrelevant to email jobs (`downloadUrl` is null; `outputFormat: "email"`); ignore them |

`deliverySummary` semantics:

- `queued` = items still `pending`; `sending` = items `processing`.
- `delivered` = items with `status = 'succeeded'` whose `delivery_status` is not `hard_bounce`/`complained` (initially all synchronously accepted sends).
- `bounced` = items with `delivery_status = 'hard_bounce'`; `complained` = `delivery_status = 'complained'`. These are filled by provider webhooks after the `250 OK`, possibly well after the job reached a terminal status.
- `failed` = items with `status = 'failed'` (synchronous failures; not billed).

A single-delivery example response:

```json
{
  "jobId": "J8kL2mN5pQ9",
  "requestId": "01936a8b-7c4d-7e2f-8a1b-3c4d5e6f7a8b",
  "jobType": "single_deliver",
  "inputFormat": "json",
  "sourceFilename": null,
  "outputFormat": "email",
  "status": "succeeded",
  "total": 1,
  "completed": 1,
  "failed": 0,
  "progressPct": 100,
  "templateId": null,
  "versionId": "EV8aCtIv3pL7",
  "templateName": null,
  "emailTemplateId": "E6fG1hI4jK9",
  "emailTemplateName": "Invoice notice with PDF",
  "deliverySummary": { "queued": 0, "sending": 0, "delivered": 1, "bounced": 0, "complained": 0, "failed": 0 },
  "messageId": "re_8812a0c",
  "channelId": "M4nP7qR2sT5",
  "routingMatchedBy": "etpl_rule_random",
  "billed": { "pdf": 2, "email": 1 },
  "totalErrors": 0,
  "errors": [],
  "startedAt": "2026-12-15T12:01:02Z",
  "finishedAt": "2026-12-15T12:01:04Z",
  "createdAt": "2026-12-15T12:01:00Z",
  "updatedAt": "2026-12-15T12:01:04Z"
}
```

A batch partial failure looks like:

```json
{
  "jobType": "batch_deliver",
  "status": "partial_failed",
  "total": 2,
  "completed": 1,
  "failed": 1,
  "progressPct": 100,
  "billed": { "pdf": 2, "email": 1 },
  "deliverySummary": { "queued": 0, "sending": 0, "delivered": 1, "bounced": 0, "complained": 0, "failed": 1 },
  "totalErrors": 1,
  "errors": [
    { "index": 1, "errorCode": "smtp_recipient_rejected", "message": "550 5.1.1 User unknown" }
  ]
}
```

## 6. Billing semantics

Quota is monthly per workspace (`email_monthly_limit`; Pro 100,000 / Business 1,000,000 / Free 0). Each delivered message charges **1 email**; each rendered PDF attachment charges **1 PDF**. A single delivery with `N` attachment slots therefore charges `(pdf: N, email: 1)` on success; with no attachments `(0, 1)`.

| Stage / outcome | Reservation | `billed.pdf` | `billed.email` | Job status |
| --- | --- | --- | --- | --- |
| Rejected synchronously at submission (`400`/`403`/`409`/`422`/`429`) | None | n/a | n/a | No job |
| Worker early failure (template/PDF/version invalid) | Released | 0 | 0 | `failed` |
| Attachment render failure or `attachments_size_exceeded` | Released | 0 | 0 | `failed` (or item failed in batch) |
| Synchronous send failure (`mail_channel_*`, `smtp_recipient_rejected`, `smtp_hard_bounce` in sync, etc.) | Released | 0 | 0 | `failed` / item failed |
| Provider accepts (`250 OK`) | Committed | N per sent message | 1 per sent message | `succeeded` (single) or per-item |
| Batch with K sent / M−K failed | Settled | K×N | K | `succeeded`/`partial_failed`/`failed` |
| Later async hard bounce/complaint webhook | No change | **not refunded** | **not refunded** | Status/billed unchanged; `deliverySummary` and audit/item update |

- `quota_exceeded` is `429` with `metric: "pdf" | "email"`, `upgradeUrl`, `billed: false`. Reservations are prepared before the job transaction and are released on failure; an expired reservation is swept.
- Console preview consumes **0 quota** and writes no audit row; console test-send consumes **0 quota** and writes an audit row with `source = "console"`, `billed_pdf = 0`, `billed_email = 0`.
- Idempotent replay of a `202` never re-reserves or re-charges.

## 7. Routing and channels

### 7.1 Precedence and resolution

1. If the request has `channelId` **or** `routingRuleId` (non-empty), that target is used (`RoutingOrigin::Api`). Both non-empty → `400 invalid_deliver_routing`. Omitting both (or passing null/empty) uses the template's binding (`RoutingOrigin::EmailTemplate`).
2. A template binding is `mailBindingType: "channel"` + `mailChannelId`, or `"rule"` + `mailRoutingRuleId`, or absent. The binding must exist in the workspace during preflight; an unbound template → `400 mail_channel_not_configured` ("No mail channel or routing rule is configured for this delivery."). A deleted channel/rule referenced by a stale request → `mail_channel_not_configured` ("…was not found in this workspace.").
3. Preflight is executed at submission (and again in the worker before sending). Validation errors surface as `400` at submission or as the job item's `errorCode`.

### 7.2 Channel health

A channel is **healthy/available** iff: `deletedAt IS NULL` AND `enabled = true` AND (`mode != "managed_domain"` OR `dnsVerified = true`).

| Target | Failure → error code |
| --- | --- |
| Explicit channel not found / deleted | `400 mail_channel_not_configured` |
| Channel `enabled = false` | `400 mail_channel_disabled` (includes `pausedReason` when known: `user_disabled`, `bounce_circuit_breaker`, `plan_downgraded`, `credentials_purged`) |
| `managed_domain` and `dnsVerified = false` | `400 mail_channel_dns_not_verified` |
| Rule not found / deleted / no channels | `400 mail_channel_not_configured` |
| Rule has channels, but none healthy; all enabled channels are unverified managed domains | `400 mail_channel_dns_not_verified` |
| Rule has channels, but none healthy otherwise | `400 mail_channel_disabled` (first `pausedReason` if any) |

### 7.3 Strategies and failover

| Strategy | Channel count | Sending behavior |
| --- | --- | --- |
| direct channel binding / API `channelId` | exactly 1 | Send through that channel; **never** failover |
| rule `strategy: "single"` | rule must contain exactly 1 channel | Send through that channel; **never** failover |
| rule `strategy: "random_pool"` | rule must contain **at least 2** channels | Filter to healthy candidates; pick one at random. On a failover-eligible error and ≥ 2 candidates, exclude the attempted channel, pick another healthy candidate at random, and retry **once** (idempotency key `{attempt}:failover`). |

Failover classification (`MailSendErrorKind`):

| Error class | Examples | Failover in `random_pool`? |
| --- | --- | --- |
| `RecipientRejected` | SMTP `550`/`551`/`553`, Resend invalid recipient | **No** — fail immediately (error code `smtp_recipient_rejected`) |
| `PayloadTooLarge` | SMTP `552`, HTTP `413` | **No** — fail immediately (`mail_payload_too_large`) |
| `ChannelAuthFailed` | SMTP `535` auth failure, Resend `401`/`403`, SES IAM denial | Yes, once |
| `ChannelTransient` | TCP/TLS timeout, DNS transient failure, SMTP `421`/`450`/`451`, upstream HTTP `429`/`5xx` | Yes, once |

Failover uses channel ordering only as membership; the pool is randomized. `routingMatchedBy` on the audit record / single-job response identifies the path taken:

| Value | Meaning |
| --- | --- |
| `api_channel` | API `channelId` |
| `api_rule_single` | API `routingRuleId` with `single` strategy |
| `api_rule_random` | API `routingRuleId` with `random_pool`, first channel succeeded |
| `api_rule_failover` | API `routingRuleId`, second channel after failover succeeded |
| `etpl_channel` | Template channel binding |
| `etpl_rule_single` | Template rule binding with `single` strategy |
| `etpl_rule_random` | Template rule binding with `random_pool`, first channel succeeded |
| `etpl_rule_failover` | Template rule binding, second channel after failover succeeded |

### 7.4 Routing summary

Template detail (`GET /api/v1/email-templates/{id}`) returns `routing` as `null` or one of:

```json
{
  "bindingType": "channel",
  "id": "M4nP7qR2sT5",
  "name": "Customs desk (Resend)",
  "mode": "byo_resend",
  "failoverEnabled": false,
  "hasDisabledTarget": false,
  "channels": [
    { "id": "M4nP7qR2sT5", "name": "Customs desk (Resend)", "mode": "byo_resend", "enabled": true, "dnsVerified": null, "pausedReason": null }
  ]
}
```

```json
{
  "bindingType": "rule",
  "id": "R2sT5uV8wX1",
  "name": "Customs high-availability pool",
  "strategy": "random_pool",
  "failoverEnabled": true,
  "hasDisabledTarget": false,
  "channels": [
    { "id": "M4nP7qR2sT5", "name": "Customs desk (Resend)", "mode": "byo_resend", "enabled": true, "dnsVerified": null, "pausedReason": null },
    { "id": "M6sW2xY8zA3", "name": "Customs desk (SMTP)", "mode": "byo_smtp", "enabled": true, "dnsVerified": null, "pausedReason": null }
  ]
}
```

- `dnsVerified` is `true`/`false` only for `managed_domain`; it is `null` for BYO channels.
- `hasDisabledTarget`: for a channel binding, `!healthy`; for a `single` rule, any listed channel unhealthy; for a `random_pool` rule, no channels or all channels unhealthy.
- The v1 **list** endpoint does not return `routing`. The console list returns a compact summary: `{bindingType, id, name, strategy?, mode?}`.
- `routing` reflects the template's configured binding. A request-level `channelId`/`routingRuleId` override is not reflected here.

### 7.5 Channel types and requirements

| `mode` | Credentials / config | Requirements and behavior |
| --- | --- | --- |
| `byo_resend` | `apiKey` (encrypted at rest; only `apiKeyHint`/`hasSecret` returned) | Create-time probe validates the key; idempotency key `attempt_token` forwarded to Resend; default pacing 15/s |
| `byo_smtp` | `host`, `port`, `tlsMode` (`implicit_tls` or `starttls`), `username`, `password` (encrypted) | Port whitelist: `465` (implicit TLS), `587` or `2525` (STARTTLS); port `25` only when explicitly enabled server-side. Host is resolved once and IP-pinned with private/loopback/metadata ranges blocked (`400 mail_channel_ssrf_blocked`); every connect is re-validated. Default pacing 5/s; no protocol-level idempotency key (relies on `provider_message_id` guard) |
| `byo_ses` | `region`, `accessKeyId`, `secretAccessKey` (encrypted) | Create-time probe via `sesv2:GetAccount`; default pacing 15/s |
| `managed_domain` | `domain` + optional `fromLocalPart` (default `noreply`); `fromEmail` is synthesized as `{fromLocalPart}@{domain}` and must match the managed domain | Registers the domain with the platform's managed provider; `dnsVerified` becomes true only when SPF **and** DKIM pass (DMARC optional). Domain must not be a platform-reserved or public free-mail domain; globally unique across workspaces once verified (`409 managed_domain_already_claimed`). **Current delivery limitation:** `/api/v1/deliver*` workers exclude `managed_domain` channels; they remain usable only for console test-sends and platform features. |

Common channel constraints: `name` 1..=80; `fromEmail` valid and must match the managed domain for `managed_domain`; `fromName` ≤ 120 without CR/LF; `replyTo` optional valid address without whitespace/CR/LF; `mode` and `managed_domain` are immutable after creation. Channels/page counts: Free 0, **Pro 3**, **Business 100** (`plans.toml`; older docs saying Business 10 are stale); over limit → `403 mail_channel_quota_exceeded` (checked on create; a downgrade pauses excess channels with `paused_reason: "plan_downgraded"`). Channels and routing rules are created, edited, tested, and deleted **only in the console** (`/api/settings/mail/channels*`, `/api/settings/mail/routes*`).

**Current worker behavior for `managed_domain`:** the API submission preflight accepts an enabled, DNS-verified `managed_domain` target and returns `202`; the delivery worker then filters candidate channels to `mode != "managed_domain"` before sending. If no BYO candidate remains, the job/item fails with `mail_channel_disabled` ("Managed custom domain channels are not supported; configure a BYO channel." / "No supported BYO mail channel is available."), no email is sent, and the reservation is released. When a `random_pool` contains both BYO and managed-domain channels, only the BYO channels are candidates. Console `test-deliver` (`send`) uses the API routing resolver, which does not apply this filter. This is an implementation limitation; the architecture docs describe managed-domain sending as supported.

### 7.6 Routing rules, concurrency, and pacing

- Routing rules: name 1..=80, description ≤ 240, `strategy` `random_pool` (≥ 2 channels) or `single` (exactly 1 channel); channels must belong to the workspace and not be deleted at save time (they may be disabled; `hasDisabledTarget` warns). At most **50 routing rules** per workspace (`409 routing_rule_limit_exceeded`). Rules are managed in the console only.
- Deleting a channel is refused while any non-deleted routing rule or non-deleted email template references it: `409 mail_channel_in_use` (with `referencedBy.routingRules[]` and `referencedBy.emailTemplates[]`). Deleting a routing rule is refused while any non-deleted email template references it: `409 routing_rule_in_use` (with `referencedBy[]`). A template soft-delete or rebinding releases the email-template reference (it does not require the template to be enabled or published).
- Worker concurrency and pacing: batch jobs respect a per-workspace in-flight gate (Pro 5, Business 15; Free 2; default 30), with fair requeue when saturated. Sends are smoothed per `mail_channel_id` by a token bucket: `byo_smtp` default 5/s, Resend/SES (BYO and managed) default 15/s; tune via `MAIL_PACING_SMTP_PER_SEC` / `MAIL_PACING_API_PER_SEC`. Single deliveries on the real-time stream bypass the workspace gate.
- A batch of 100 emails over a BYO SMTP channel at 5/s therefore takes at least ~20 s of sending time after rendering; poll accordingly.

## 8. Console test-deliver (preview and test send)

Console-only endpoint: `POST /api/email-templates/{id}/versions/{versionId}/test-deliver` (`pdfpost_session` cookie + same-origin CSRF; any workspace role; Pro+). It is **not** available on `/api/v1/*` or MCP.

Request:

```json
{
  "mode": "preview",
  "to": null,
  "data": null,
  "override": null
}
```

- `mode`: `"preview"` or `"send"` (case-insensitive; anything else → `400 invalid_template_params`).
- `data`: optional object; when omitted/null, `sampleData` is used. Must be an object (`400 invalid_template_params` otherwise). `sampleData` is used even when `{ data: null }`.
- `override`: optional unsaved-content override `{ subject?, bodyFormat?, bodyContent?, variables?, attachments? }` (used by the console editor to preview/send unsaved edits). Omitted fields fall back to the stored version content; override `attachments` replace the stored slots. Overrides are validated like stored content.
- Any version status (`draft`/`active`/`published`) of an existing template of the workspace can be tested; the template does not have to be enabled for `preview`. `send` needs a resolvable healthy route (template binding).

`mode: "preview"`:

- Rate limit **60/minute/workspace**; over limit → `429 preview_rate_limit_exceeded` (`retryAfterSecs`, `billed: false`).
- No email is sent, no quota is charged, and **no audit log** is written.
- Does **not** validate `data` against the merged schema; it interpolates what is available (missing values render empty).
- Response `200`: `{mode: "preview", subject, bodyFormat, bodyHtml, bodyText, attachments: [{slotIndex, pdfTemplateId, pdfTemplateName, filename, dataPath, valid}]}`. `bodyText` is null for `html`; `bodyHtml` is null for `text`; for `markdown` both are set (`bodyHtml` safe HTML, `bodyText` raw interpolated Markdown). The response carries a strict sandbox CSP header, and the console renders the HTML in a sandboxed iframe.
- Attachment previews include the sanitized `filename` and `valid` (whether the PDF template still resolves); no PDFs are rendered.

`mode: "send"`:

- Rate limit **30/hour/workspace**; over limit → `429 preview_rate_limit_exceeded` (same error code; `retryAfterSecs`, `billed: false`).
- `to` is required and must be one valid address (`400 invalid_mail_channel_params` otherwise).
- Validates `data` against the merged schema (`422 schema_validation_failed`); resolves and renders attachments (≤ 50 pages each, ≤ 18 MiB total); preflights the template's routing binding; sends synchronously through the resolved healthy channel (including failover rules for a `random_pool`). It does not support `channelId`/`routingRuleId` overrides.
- **0 quota**: writes an audit row with `source = "console"`, `billed_pdf = 0`, `billed_email = 0`, and a `usage_facts` fact with `source = "console"`, `billed = false`. Webhooks and rollups skip console-source records for usage and circuit-breaker calculations.
- Response `200`: `{mode: "send", requestId, messageId, channelId, routingMatchedBy, renderedSubject, attachments: [{slotIndex, filename, byteSize}], latencyMs}`. On send failure the error is returned and a failed console audit row is written.

## 9. Webhooks, bounces, and the circuit breaker

Provider receipts arrive at `POST https://api.pdfpost.app/api/webhooks/mail/{provider}` (`resend` or `ses`); there is no session and no API key. This endpoint is for providers, not for agents; do not call it.

- **Verification**: Resend uses Svix headers (`svix-id`, `svix-timestamp`, `svix-signature`) with a ±300 s timestamp window and HMAC-SHA256; SES (SNS) checks `x-amz-sns-message-type`, a `TopicArn` allowlist, a `SigningCertURL` restricted to `https://sns.<region>.amazonaws.com/*.pem`, and the X.509 signature. Verification failures → `401 unauthorized`. A durable outbox record (`pdfpost.jobs.rt.mail_webhook`) is written; queue failure → `503 service_unavailable` so the provider retries.
- **Events**: Resend `email.delivered` / `email.bounced` / `email.complained`; SES SNS `Notification` types `Delivery` / `Bounce` / `Complaint`. Any SES `Bounce` notification is normalized as a hard bounce (the soft/hard bounce subtype is not distinguished). Other event types return `200 {status: "ignored"}`. SES subscription confirmations return `200 {status: "subscription_confirmation_received"}`; an unknown provider returns `404 not_found`.
- **Correlation**: first `audit_logs` by `provider_message_id` within the last 7 days; if absent (for example batch deliveries, which write `batch_job_items`), then `batch_job_items` joined to `batch_jobs`. If neither matches (older than 7 days or unknown) → `200 {status: "not_found_ignored"}`.
- **Console test immunity**: if the correlated audit row has `source = "console"`, a hard bounce only updates that audit row's `error_code = 'smtp_hard_bounce'`; no `usage_facts` are written, no circuit breaker is evaluated, and the response is `{status: "ignored_console_test", circuitBreakerTripped: false}`.
- **Effects on real deliveries**:
  - `delivered` → `deliverySummary.delivered` increases (item `status` stays `succeeded`; `delivery_status = 'delivered'`).
  - `hard_bounce` → single delivery audit row: `status = 'failed'`, `error_code = 'smtp_hard_bounce'`; batch: `batch_job_items.delivery_status = 'hard_bounce'`. `batch_jobs.completed_items` and `billed` are **not** decremented; quota is **not** refunded. `deliverySummary` shows `bounced` and no longer counts that item as `delivered`.
  - `complained` → `delivery_status = 'complained'`; counted in `complained`.
  - Each event writes an idempotent usage-fact adjustment keyed by `wh:<event>:<provider_message_id>` (duplicate webhooks are no-ops).
- **Bounce/complaint circuit breaker**: evaluated for the channel on hard bounce/complaint. Thresholds (7-day window): `attempted >= 20 AND bounce_rate > 0.03`, **or** `complaints >= 2`. When tripped, the channel is set `enabled = false`, `paused_reason = 'bounce_circuit_breaker'`; the console cannot re-enable it (`400 mail_channel_circuit_broken`) — only platform support can clear it. Evaluation is restricted to `mode = 'managed_domain'` channels, and console test sends are excluded. Because the delivery worker currently excludes `managed_domain` channels from `/api/v1/deliver*`, this breaker does not trip from API/MCP deliveries in the current implementation.

## 10. Email logs

### 10.1 Open API / MCP — `GET /api/v1/email-templates/{id}/logs` (MCP `get_email_template_logs`)

Requires `logs:read` + Pro/Business. Query:

| Param | Values | Default |
| --- | --- | --- |
| `status` | `succeeded` \| `failed` \| `processing` (or `all`/omitted for no filter) | no filter |
| `source` | `api` \| `agent` \| `console` (or `all`/omitted) | no filter |
| `limit` | 1..=100 | 20 |

Response: `{emailTemplateId, retentionDays, limit, maxLimit: 100, items: [...]}` ordered newest first, clipped to the plan retention window (Free 7 / Pro 30 / Business 90 days). Unknown/cross-workspace template → `404 not_found`. `recipientEmail` is masked: `alice@example.com` → `a***@example.com`; a non-email value → `***`; an empty value stays `""`.

Item fields: `id`, `requestId`, `jobId`, `channel` (`"email"`), `source` (`api`/`agent`/`console`), `status` (`succeeded`/`failed`/`processing`), `emailVersionId`, `mailChannelId`, `routingMatchedBy`, `recipientEmail` (masked), `providerMessageId`, `apiKeyPrefix`, `recordCount`, `validateMs`, `renderMs`, `deliverMs`, `pdfBytes`, `httpStatus`, `errorCode`, `billedPdf`, `billedEmail`, `isBilled`, `createdAt`.

### 10.2 Console — `GET /api/email-templates/{id}/logs`

Console session + any workspace member; supports `status`, `source`, and either `page`/`pageSize` (`5` | `10` | `20`; response has `pagination`) or `cursor`/`limit` (1..=100). It returns the raw `recipientEmail` (not masked). Use the v1 endpoint for agent/API log inspection.

## 11. Common error responses

```json
{
  "error": "invalid_deliver_routing",
  "message": "Specify either `channelId` or `routingRuleId`, not both.",
  "requestId": "01936a8b-7c4d-7e2f-8a1b-3c4d5e6f7a8b"
}
```

```json
{
  "error": "recipient_limit_exceeded",
  "message": "At most 10 unique `cc` recipients are allowed per email.",
  "requestId": "01936a8b-7c4d-7e2f-8a1b-3c4d5e6f7a8b",
  "maxCc": 10,
  "billed": false
}
```

```json
{
  "error": "schema_validation_failed",
  "message": "Input data failed merged email template schema validation.",
  "requestId": "01936a8b-7c4d-7e2f-8a1b-3c4d5e6f7a8b",
  "billed": false,
  "fields": [
    { "path": "invoice.consignee.name", "code": "required", "message": "Missing required field `invoice.consignee.name`.", "index": 0 }
  ]
}
```

The full error table with causes and fixes is in [limits-and-validation.md](limits-and-validation.md#7-error-codes).

## Doc-vs-code notes

- `architecture/apis/email_template.md` §5.2 shows the `POST /api/v1/deliver` response as `{jobId, requestId, status, total, statusUrl}`. The actual single-delivery response is `{jobId, requestId, status: "queued", pollUrl, estimatedAttachments}`. Batch returns `{jobId, requestId, status: "queued", total, pollUrl}`. Both use `pollUrl` (a relative path), not `statusUrl`/`total` on single.
- The same document's delivery example uses attachment override fields `{templateId, versionId, filename, dataPath}`; the actual fields are `{pdfTemplateId, pdfVersionId, filenameRule, dataPath}`.
- Docs show `deliverySummary` as `{delivered, bounced, complained}`. The API returns six counters: `{queued, sending, delivered, bounced, complained, failed}`.
- Docs describe `managed_domain` as a supported delivery channel with a 3% bounce circuit breaker. The current email delivery worker filters `managed_domain` out of `/api/v1/deliver*` candidate channels; transport support and console test-send still accept it. The circuit breaker is also restricted to `managed_domain` channels.
- Docs describe webhook processing via a NATS consumer; the current API handler verifies the webhook, writes the outbox record, and performs correlation, status/usage updates, and circuit-breaker evaluation within the request transaction (queue failures still return `503`).
- Docs show a `batch_job_items` route and `attempt_token` idempotency; implementation matches. Single and batch `jobId` values are 11-character opaque short IDs.
- `architecture/apis/email_template.md` says `email` scope for `GET /api/v1/jobs/:jobId`; the endpoint accepts a key with `render` **or** `email` and then enforces the scope matching the job type (`email` for `single_deliver`/`batch_deliver`).
- Console logs do not mask recipients; only the v1 logs endpoint masks `recipientEmail`.

## Sources

- Docs: `architecture/apis/email_template.md` (§2, §4.4, §4.5, §5.2–5.5, §6), `architecture/apis/open_api.md` (§1.2–1.3, §6.8, §7, §8), `architecture/apis/mail_channel.md`, `architecture/models/mail_channel.md`, `architecture/designs/mail_delivery_pipeline.md`, `architecture/designs/mail_routing_and_security.md`.
- Code: `pdfpost-api/src/email_templates/{data_plane.rs,versions.rs,templates.rs,mod.rs,error.rs}`, `pdfpost-api/src/mail_channels.rs` (channel CRUD, routing rules, `MailRoutingResolver` preflight/failover, webhook handler, circuit breaker), `pdfpost-api/src/mail_transport.rs` (adapters, SMTP/TLS, MIME, error taxonomy), `pdfpost-api/src/pdf_templates/data_plane.rs` (job status loader, RPM), `pdfpost-api/src/pdf_render.rs` (job DTOs), `pdfpost-api/src/error.rs` (error codes and extras), `pdfpost-api/src/quota_engine.rs`.
- Worker: `pdfpost-worker/src/email_deliver.rs` (worker gate, early failures, render limits, pacing, failover, settlement), `pdfpost-worker/src/mq.rs` (streams, retry ladders, workspace concurrency gate, poison convergence), `pdfpost-worker/src/metrics_rollup.rs` (circuit-breaker evaluation, console skip), `pdfpost-worker/src/config.rs` (pacing/env defaults).
- Plans/config: `pdfpost-api/config/plans.toml`, `pdfpost-worker/src/config.rs`.
- MCP/tests/types: `pdfpost-mcp/src/lib/mcp/tools/{deliver,jobs,shared}.ts`, `pdfpost-api/tests/{email_templates_and_deliver_tests,open_api_v1_integration_tests,mail_channels_integration_tests}.rs`, `pdfpost-worker/tests/worker_email_deliver_tests.rs`, `pdfpost-web/src/lib/email-templates/types.ts`, `pdfpost-web/src/components/email-templates/EmailVersionPreviewModal.tsx`.
