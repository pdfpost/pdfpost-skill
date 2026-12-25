# Email delivery, routing, and logs

**When to read this:** you are sending email through `POST /api/v1/deliver` or `/deliver/batch` (MCP `deliver_email`, `deliver_email_batch`), passing per-slot attachment data or skipping slots with `data: {}`, configuring routing overrides, polling a delivery job, interpreting `billed` vs `deliverySummary`, understanding channels/routing rules and failover, using console test-deliver, or investigating bounces, circuit breakers, and template logs.

## 1. Prerequisites

Before any delivery:

1. Pro or Business plan (`allow_email_delivery = true`). Free → `403 plan_email_not_supported`.
2. API key with the `email` scope (and `workspace:read`, always included).
3. Email template `enabled: true` with a non-null `activeVersionId`. A draft/unlaunched/disabled template → `400 email_template_disabled`; an explicit draft `versionId` → `400 invalid_template_params`.
4. A resolvable route: either an explicit `channelId`/`routingRuleId` in the request, or a binding on the template. The route must resolve to at least one healthy channel.
5. For the current delivery worker, the resolved route must include a **BYO channel** (`byo_resend`, `byo_smtp`, `byo_ses`). `managed_domain` channels are filtered out by the worker (see §7.5).
6. Email-only `data` matching the email `inputSchema`, plus slot-ordered `attachments` (`[{pdfTemplateId, data?}]`) matching the template version's defined slots (`data: {}` skips a slot).
7. Deployed object storage (R2) must be configured for temporary delivery payloads; otherwise `503 service_unavailable` is returned at acceptance.

Submission is **asynchronous** for both single and batch delivery: the API validates synchronously, reserves quota, writes a temporary payload object and a job, and returns `202 Accepted` + `jobId`. Poll `GET /api/v1/jobs/{jobId}` to learn the outcome.

## 2. Single delivery — `POST /api/v1/deliver`

Headers: `Authorization: Bearer ppk_...`, `Content-Type: application/json`, optional `Idempotency-Key` (≤ 128 chars, 24 h replay), optional `X-PDFPost-Source: mcp | agent | api`.

| Field | Type | Required | Rules |
| --- | --- | --- | --- |
| `emailTemplateId` | string | Yes | Non-empty; must belong to this workspace (`404` otherwise) |
| `versionId` | string \| null | No | Omitted → template `activeVersionId`. Explicit: must belong to the template and be `active` or `published`. A `draft` version → `400 invalid_template_params`; unknown → `404 not_found`. |
| `to` | string | Yes | Exactly one valid address (see §2.1) |
| `cc` | string[] | No | Default `[]`; each valid; duplicates removed case-insensitively; at most **50 unique** addresses; total recipients (to + cc) ≤ 51. Each unique CC counts as 1 email quota credit (`1 + unique cc` per message). Over limit → `400 recipient_limit_exceeded` (`maxCc: 50`). |
| `replyTo` | string \| null | No | Valid address; overrides the channel's `reply_to` for this message |
| `data` | object | No | Default `{}`. **Email-only** variables (used for `subject`, `bodyContent`, and attachment `filenameRule`). Validated against email `inputSchema`. |
| `attachments` | array | When template has slots | Slot-ordered `[{pdfTemplateId, data?}]` matching the template version's defined slots in exact count and `pdfTemplateId` order (**no runtime slot override**). Pass `data: {}` (or omit `data`) on any slot to skip validating, rendering, attaching, and billing that PDF. Omit or pass `[]` only when the template defines 0 slots. See §4. |
| `channelId` | string \| null | No | Explicit channel override; mutually exclusive with `routingRuleId` |
| `routingRuleId` | string \| null | No | Explicit routing-rule override; mutually exclusive with `channelId` |

Unknown fields in the body are ignored by `serde` (MCP strict schemas reject them); sending both `channelId` and `routingRuleId` (non-empty) returns `400 invalid_deliver_routing`.

### 2.1 Address validation

An address is trimmed and must be non-empty, ≤ 254 characters, contain no whitespace or control characters, and split on a single `@` into: local part 1..=64 chars; domain 1..=253 chars containing at least one `.`, not starting/ending with `.`, and without `..`. The domain is lowercased in the stored address. Invalid addresses on single delivery produce `400 invalid_mail_channel_params`.

### 2.2 Synchronous checks (before `202`)

In order: bearer key (`401`) → `email` scope (`403 insufficient_scope`) → plan gate (`403 plan_email_not_supported`) → workspace rate limit (`429`) → `Idempotency-Key` → `emailTemplateId`, `to`, `cc`, `replyTo` → template existence/enabled/active version → route preflight → email `data` + slot-ordered `attachments` validation (skipping `{}` slots) → object-storage availability → temporary payload write (`schemaVersion: 2`) → atomic quota reservation (`active_pdf_count` PDFs, `1 + unique cc` email credits) → `batch_jobs`/`batch_job_items`/audit/outbox/idempotency writes. Failures charge nothing. Quota shortage → `429 quota_exceeded` with `metric: "pdf" | "email"`.

### 2.3 Response `202 Accepted`

```json
{
  "jobId": "J8kL2mN5pQ9",
  "requestId": "01936a8b-7c4d-7e2f-8a1b-3c4d5e6f7a8b",
  "status": "queued",
  "pollUrl": "/api/v1/jobs/J8kL2mN5pQ9",
  "estimatedAttachments": 2
}
```

- `pollUrl` is relative; prepend the API origin (`https://api.pdfpost.app`).
- `estimatedAttachments` is the number of **active (non-skipped)** attachment slots (`0..=10`) and equals the PDF quota that will be charged on success.
- `Idempotency-Key` replay returns the stored `202` JSON verbatim for 24 h when the payload hash matches; a different payload with the same key returns `409 idempotency_key_payload_mismatch`; a concurrent in-flight request returns `409 idempotency_key_in_progress` (`retryAfterSecs: 2`).

### 2.4 Worked example

```bash
curl -sS -X POST "https://api.pdfpost.app/api/v1/deliver" \
  -H "Authorization: Bearer $PDFPOST_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: invoice-E6fG1hI4jK9-INV-2026-0812" \
  -d @examples/delivery-request.json
```

`examples/delivery-request.json` sends email-only `data` plus two slot-ordered entries in `attachments[]`, so `estimatedAttachments` is `2`. Poll:

```bash
curl -sS "https://api.pdfpost.app/api/v1/jobs/J8kL2mN5pQ9" \
  -H "Authorization: Bearer $PDFPOST_API_KEY"
```

On success, the job eventually reports `status: "succeeded"`, `completed: 1`, `failed: 0`, `billed: { "pdf": 2, "email": 1 }`, `deliverySummary` with `delivered: 1`, and single-delivery extras `messageId`, `channelId`, `routingMatchedBy`.

## 3. Batch delivery — `POST /api/v1/deliver/batch`

Headers: same as single delivery, including optional `Idempotency-Key`. There is **no top-level `attachments` field** on batch delivery.

| Field | Type | Required | Rules |
| --- | --- | --- | --- |
| `emailTemplateId` | string | Yes | Same as single |
| `versionId` | string \| null | No | Same as single |
| `recipients` | array | Yes | `1..=max_batch_size` (Pro **100**, Business **200**; Free blocked). Empty → `400 invalid_template_params`; over limit → `400 batch_limit_exceeded` (`maxBatchSize`). |
| `recipients[].to` | string | Yes | Valid address. Invalid `to` is collected into 422 `fields[]`. |
| `recipients[].cc` | string[] | No | Same de-dupe and ≤ 50 rule as single (each unique CC counts as 1 email quota credit). Invalid `cc` fails immediately with `400`. |
| `recipients[].replyTo` | string \| null | No | Valid address; overrides channel `reply_to` for that recipient |
| `recipients[].data` | object | No | Default `{}`; **email-only** variables for this recipient |
| `recipients[].attachments` | array | When template has slots | Per-recipient slot-ordered `[{pdfTemplateId, data?}]` matching the template version's slots. Each recipient can skip any slot independently with `data: {}`. |
| `channelId` / `routingRuleId` | string \| null | No | Same mutual exclusion and override precedence as single |

Behavior:

- **All-or-nothing validation.** Every recipient's email `data` and per-slot `attachments[]` are validated before anything is queued. Any error rejects the whole batch with `0` quota (`422 schema_validation_failed`, `fields[]` up to 50 entries with `index`).
- **Reservation**: `need_pdf = sum(active non-skipped PDF slots across all recipients)`, `need_email = recipients.length`. If quota is insufficient → `429 quota_exceeded`.
- **Queues**: ≤ 50 recipients → small batch queue, > 50 → large batch queue. Respects workspace concurrency gate (Pro 5 / Business 15) and per-channel pacing.
- **Per-recipient settlement**: each recipient bills `1 + unique cc` email credits plus only **its own** active (non-skipped) PDF count on success; failed recipients release their reservation.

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

## 4. Per-slot attachment payloads & skipping (`data: {}`)

Delivery requests **cannot** override the email template version's attachment slot list, `pdfVersionId` pin, or `filenameRule`. Every slot payload has exactly two fields:

```json
{ "pdfTemplateId": "K7mN2pQ9xR4", "data": { "consignee": { "name": "Harbor Freight GmbH" }, "amount": 12480.5, "currency": "EUR" } }
```

| Slot `data` | Effect |
| --- | --- |
| Non-empty object `{ ... }` | Validated against that slot's PDF template schema (`attachments[slot].data.*`), rendered (≤ 100 pages async / ≤ 50 console test-send), attached with `filenameRule` interpolated from email `data`, and billed `1` PDF quota on send success |
| Empty object `{}` (or omitted `data`) | **Skipped**: no schema validation, no PDF render, no attachment emitted, `0` PDF quota reserved/billed |
| Wrong slot count or wrong `pdfTemplateId` order | Rejected with `422 schema_validation_failed` (`invalid_attachments_length` or `attachment_template_mismatch`) |

Constraints:

- Total rendered PDF bytes ≤ 18 MiB per message (else `attachments_size_exceeded`, reservation released).
- Dynamic image values in slot `data` run under `DataImagePolicy::TempOnly`: `asset:`/`builtin:`/`data:`/`https://` values are rejected (`temp_asset_protocol_forbidden`). Keep images in attached PDF templates as static `asset:`/`builtin:` elements or defaults.
- Skip example: [delivery-request-skip-attachment.json](../examples/delivery-request-skip-attachment.json).

## 5. Async job model

### 5.1 Job types and statuses

| `jobType` | Created by | Queue | Scope to poll |
| --- | --- | --- | --- |
| `single_deliver` | `POST /api/v1/deliver` | real-time (`pdfpost.jobs.rt.deliver`), 1 item | `email` + Pro/Business |
| `batch_deliver` | `POST /api/v1/deliver/batch` | batch small (≤ 50) / large (> 50) | `email` + Pro/Business |

Job statuses: `queued` → `processing` → `succeeded` | `partial_failed` | `failed`.

Polling: `GET /api/v1/jobs/{jobId}` (MCP `get_job`) returns `404 not_found` for unknown/other-workspace jobs; scope is checked against the job type (`email` for delivery jobs). Use backoff (1–2 s, then 5 s, then 10–30 s).

Worker retry & watchdog behavior:

- Transient failures are retried with backoff (RT 2/5/15/30 s; small 5/20/60/180 s; large 10/30/90/300 s; up to 5 attempts). Already-sent items (`provider_message_id` written) are never re-sent.
- Exhausted retries converge with `worker_max_retries_exceeded`, settling only already-sent items.
- The stuck-job watchdog runs every 60 s: re-arms email jobs idle 15–60 min, and force-converges jobs idle > 60 min with `job_watchdog_timeout`.

### 5.2 Job response (`GET /api/v1/jobs/{jobId}`)

Email jobs return (`outputFormat: "email"`, `inputFormat: "json"`):

| Field | Notes |
| --- | --- |
| `jobId`, `requestId`, `jobType`, `status`, `total`, `completed`, `failed`, `progressPct` | `progressPct = floor((completed + failed) × 100 / total)`, clamped 0..100 |
| `versionId`, `emailTemplateId`, `emailTemplateName` | Email template and delivered version |
| `deliverySummary` | `{queued, sending, delivered, bounced, complained, failed}` computed live from items |
| `messageId`, `channelId`, `routingMatchedBy` | Present for `single_deliver` once known; omitted on batch |
| `billed` | `{pdf, email}` committed counts from quota reservation (exact sum of active non-skipped PDFs for sent items) |
| `totalErrors`, `errors[]` | Up to 100 entries of `{index, errorCode, message, sourceRow?}` |
| `startedAt`, `finishedAt`, `createdAt`, `updatedAt` | Timestamps |

Example single-delivery response:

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

## 6. Billing semantics

Each delivered message charges **`1 + unique cc` email credits** plus **1 PDF per active (non-skipped) attachment slot** (`data != {}`).

| Stage / outcome | Reservation | `billed.pdf` | `billed.email` | Job status |
| --- | --- | --- | --- | --- |
| Rejected synchronously at submission (`400`/`403`/`409`/`422`/`429`) | None | n/a | n/a | No job |
| Worker early failure (template/PDF/version invalid) | Released | 0 | 0 | `failed` |
| Attachment render failure or `attachments_size_exceeded` | Released | 0 | 0 | `failed` (or item failed) |
| Synchronous send failure | Released | 0 | 0 | `failed` / item failed |
| Provider accepts (`250 OK`) | Committed | active PDFs for that recipient | `1 + unique cc` | `succeeded` / per-item |
| Batch with partial failures | Settled per recipient | sum of active PDFs for sent items | sent count | `partial_failed` |
| Later async hard bounce/complaint webhook | No change | **not refunded** | **not refunded** | `deliverySummary` updated |

## 7. Routing and channels

### 7.1 Precedence and resolution

1. If the request has `channelId` **or** `routingRuleId` (non-empty), that target is used (`RoutingOrigin::Api`). Both non-empty → `400 invalid_deliver_routing`. Omitting both uses the template's binding (`RoutingOrigin::EmailTemplate`).
2. Unbound template → `400 mail_channel_not_configured`.

### 7.2 Channel health

A channel is **healthy** iff `deletedAt IS NULL` AND `enabled = true` AND (`mode != "managed_domain"` OR `dnsVerified = true`). Failures map to `400 mail_channel_not_configured`, `400 mail_channel_disabled` (optional `pausedReason`), or `400 mail_channel_dns_not_verified`.

### 7.3 Strategies and failover

| Strategy | Channel count | Behavior |
| --- | --- | --- |
| Direct channel / API `channelId` | 1 | Never failover |
| Rule `strategy: "single"` | 1 | Never failover |
| Rule `strategy: "random_pool"` | ≥ 2 | Random healthy candidate; retries **once** on another healthy candidate for `ChannelAuthFailed` / `ChannelTransient` (`429`/`5xx`, timeout, SMTP `421/450/451`). Never fails over on `RecipientRejected` (`550/551/553`) or `PayloadTooLarge` (`552`). |

`routingMatchedBy` values: `api_channel`, `api_rule_single`, `api_rule_random`, `api_rule_failover`, `etpl_channel`, `etpl_rule_single`, `etpl_rule_random`, `etpl_rule_failover`.

### 7.4 Routing summary

Template detail (`GET /api/v1/email-templates/{id}`) returns `routing` as `null` or a channel/rule summary containing `bindingType`, `id`, `name`, `mode`/`strategy`, `failoverEnabled`, `hasDisabledTarget`, and `channels[]`.

### 7.5 Channel types and requirements

| `mode` | Notes |
| --- | --- |
| `byo_resend` | Encrypted API key; default pacing 15/s |
| `byo_smtp` | Port 465 (implicit TLS), 587/2525 (STARTTLS); IP-pinned SSRF guard; default pacing 5/s |
| `byo_ses` | Encrypted IAM credentials; default pacing 15/s |
| `managed_domain` | Requires SPF + DKIM verification. **Current delivery limitation:** `/api/v1/deliver*` workers exclude `managed_domain` channels; a route with only managed-domain targets is accepted (`202`) at preflight and then fails in the worker with `mail_channel_disabled`. Use a BYO channel for API/MCP delivery. |

### 7.6 Routing rules, concurrency, and pacing

- Max **50 routing rules** per workspace (`409 routing_rule_limit_exceeded`). Console-only CRUD.
- Channel/rule deletion refused while referenced (`409 mail_channel_in_use` / `409 routing_rule_in_use`).
- Batch jobs respect workspace concurrency gate (Pro 5, Business 15; Free 2) and per-channel pacing (`byo_smtp` 5/s, Resend/SES 15/s).

## 8. Console test-deliver (preview and test send)

Console-only endpoint: `POST /api/email-templates/{id}/versions/{versionId}/test-deliver` (`pdfpost_session` cookie + CSRF; Pro+). Not available on `/api/v1/*` or MCP.

Request: `{ "mode": "preview" | "send", "to": string | null, "data": object | null, "attachments": [{ "pdfTemplateId": "...", "data": {} }] | null, "override": object | null }`.

- `mode: "preview"` (60/min/workspace, 0 quota, no audit): returns `{ mode: "preview", subject, bodyFormat, bodyHtml, bodyText, attachments: [{ slotIndex, pdfTemplateId, pdfTemplateName, filename, valid, skipped }] }`.
- `mode: "send"` (30/hour/workspace, 0 quota, `source = "console"`, excluded from bounce circuit breaker): validates email `data` and active (non-skipped) `attachments[]`, renders non-skipped PDFs (≤ 50 pages each, ≤ 18 MiB total), sends via template binding.

## 9. Webhooks, bounces, and the circuit breaker

Provider callbacks arrive at `POST /api/webhooks/mail/{provider}` (`resend` or `ses`). Not for agents.

- Resend verifies Svix HMAC signatures; SES verifies SNS X.509 signatures and `TopicArn`.
- Correlates by `provider_message_id` within 7 days (`audit_logs` then `batch_job_items`).
- Console test sends (`source = "console"`) are immune to usage updates and circuit breaking.
- `hard_bounce` / `complained` update `deliverySummary` and usage facts (`wh:<event>:<provider_message_id>`); **quota is never refunded**.
- Circuit breaker applies only to `managed_domain` channels (7-day `attempted >= 20 AND bounce_rate > 0.03`, or `complaints >= 2`).

## 10. Email logs

- **Open API / MCP**: `GET /api/v1/email-templates/{id}/logs` (`logs:read` + Pro+). Filters: `status`, `source`, `limit` (`1..=100`, default 20). Returns `{emailTemplateId, retentionDays, limit, maxLimit: 100, items}` with `recipientEmail` **masked** (`a***@example.com` or `***`).
- **Console**: `GET /api/email-templates/{id}/logs` returns unmasked recipients with pagination.

## 11. Common error responses

```json
{
  "error": "schema_validation_failed",
  "message": "Input data failed email template or attachment schema validation.",
  "requestId": "01936a8b-7c4d-7e2f-8a1b-3c4d5e6f7a8b",
  "billed": false,
  "fields": [
    { "path": "data.invoiceNo", "code": "required", "message": "Missing required field `data.invoiceNo`." },
    { "path": "attachments[0].data.consignee.name", "code": "required", "message": "Missing required field `consignee.name`." }
  ]
}
```

Full error table: [limits-and-validation.md](limits-and-validation.md#7-error-codes).

## Behavior notes

- `POST /api/v1/deliver` returns `{jobId, requestId, status: "queued", pollUrl, estimatedAttachments}` (no `total`, no `statusUrl`). Batch returns `{jobId, requestId, status: "queued", total, pollUrl}`.
- Delivery `attachments` items are `{pdfTemplateId, data?}` (`data: {}` skips that slot). Batch deliveries place `attachments` inside each `recipients[]` entry with no top-level `attachments`.
- `deliverySummary` returns six counters: `{queued, sending, delivered, bounced, complained, failed}`.
- The current email delivery worker filters `managed_domain` out of `/api/v1/deliver*` candidate channels; console test-send still accepts it.
- `GET /api/v1/jobs/:jobId` accepts a key with `render` **or** `email` and then enforces the scope matching the job type (`email` for `single_deliver`/`batch_deliver`).
- Console logs do not mask recipients; only the v1 logs endpoint masks `recipientEmail`.
