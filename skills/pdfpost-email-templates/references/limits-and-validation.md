# Email limits, validation stages, and errors

**When to read this:** you need to check a plan, quota, rate limit, retention window, or numeric cap for email templates/delivery; you want to know *where* a rule is enforced (draft save vs publish vs submission vs worker); or you received an error code and need the cause and fix.

Cross-cutting plan/limit tables live in [../pdfpost-api/references/limits-and-plans.md](../../pdfpost-api/references/limits-and-plans.md); this file covers the email domain in detail.

## 1. Plans and entitlements

Only `free`, `pro`, and `business` plans exist.

| Entitlement | Free | Pro | Business |
| --- | ---: | ---: | ---: |
| `allow_email_delivery` | false | true | true |
| `max_batch_size` (email recipients / render records) | 10 | 100 | 200 |
| `rate_limit_rpm` (workspace data-plane RPM) | 20 | 45 | 90 |
| `max_pdf_templates` | 10 | not set (no cap) | not set (no cap) |

Workspace/account limits: `max_active_api_keys = 50`, `max_mail_routing_rules = 50`, `max_workspaces_per_user = 10`, `max_owned_free_workspaces = 1`.

- Every `/api/v1/email-templates*` and `/api/v1/deliver*` endpoint requires `allow_email_delivery = true`; Free → `403 plan_email_not_supported` (`upgradeUrl: "/app/billing"`).
- Creating an API key with the `email` scope on Free → `403 plan_email_not_supported`.
- Delivery-job polling (`GET /api/v1/jobs/{jobId}`) enforces the job-type scope (`email` for delivery jobs) without re-checking `allow_email_delivery`.

## 2. Email template and content limits

| Item | Limit | Where enforced |
| --- | --- | --- |
| `name` | 1..=80 chars after trim | Create (and console `PATCH`) |
| `description` | ≤ 500 chars after trim | Create (and console `PATCH`) |
| `changelog` | ≤ 500 chars after trim | Create, `PUT`, `POST /versions` |
| `subject` | ≤ 500 chars after trim; no `\r`, `\n`, `\0`; interpolation closed | Create, `PUT`, `POST /versions`; rendered subject sanitized/truncated to 500 |
| `bodyFormat` | `html` \| `text` \| `markdown` (default `html`) | Create, `PUT`, `POST /versions` |
| `bodyContent` | ≤ 512 KiB (524,288 UTF-8 bytes) | Create, `PUT`, `POST /versions` |
| `sampleData` | Email-only JSON object; serialized ≤ 512 KiB | Create, `PUT`, `POST /versions`; not schema-checked at save |
| Email variables | Type `string`/`number`/`boolean`/`date`/`enum`; dotted keys 1..=4 segments `[A-Za-z_][A-Za-z0-9_]*`; reserved `__proto__`/`constructor`/`prototype` rejected; `enum` must have non-empty `values` | Create, `PUT`, `POST /versions`, console publish, deliver |
| Attachment slots | 0..=10 (`slotIndex` 0..=9); `{pdfTemplateId, pdfVersionId?, filenameRule}` (duplicate `pdfTemplateId` allowed by slot order) | Create, `PUT`, `POST /versions` |
| `filenameRule` | 1..=240 chars after trim; no `\r`, `\n`, `\0`; interpolation closed; rendered from email `data`; sanitized ≤ 180 chars incl. `.pdf`; fallback `document.pdf` | Save (1..=240); render time (sanitize) |
| Pinned `pdfVersionId` | Must belong to the PDF template and be `active` or `published` | Save, publish, deliver resolution, worker |
| Rendered attachment bytes | ≤ 18 MiB (18,874,368 bytes) total per message | Worker; `test-deliver` send |
| Attachment PDF pages | ≤ 100 pages per attachment in async delivery; ≤ 50 pages in console `test-deliver` send | Worker / `test-deliver` (`page_limit_exceeded`) |
| Version list | ≤ 25 items per request (hard cap, no cursor) | `GET /versions` |
| Template logs | ≤ 100 rows per request (v1); clipped by plan retention | v1 logs endpoint |
| Email template list | `limit` default 20, clamped 1..=100; `status` default `enabled` | v1 list |
| Request JSON body | Documented batch cap 32 MiB; MCP 36 MiB; **effective Open API limit ~2 MiB** (default 2,097,152 bytes) | Larger bodies return HTTP `413` plain text |
| Job error list | ≤ 100 errors returned; `totalErrors` reflects all failed items | Job view |
| Batch validation field errors | ≤ 50 entries in `fields[]` | Batch submission |

## 3. Delivery and routing limits

| Item | Limit / rule | Error |
| --- | --- | --- |
| `to` | Exactly one valid address per message | `400 invalid_mail_channel_params` |
| `cc` | ≤ 50 unique addresses after case-insensitive de-dupe; `to + cc` ≤ 51 (`1 + unique cc` email credits per message) | `400 recipient_limit_exceeded` (`maxCc: 50`) |
| Batch recipients | 1..=`max_batch_size` (Pro 100, Business 200; Free blocked) | `400 batch_limit_exceeded`, empty `400 invalid_template_params` |
| Delivery `attachments` | Exact slot count and `pdfTemplateId` order matching template version; `data: {}` skips slot | `422 schema_validation_failed` (`invalid_attachments_length` / `attachment_template_mismatch`) |
| `channelId` + `routingRuleId` | Mutually exclusive | `400 invalid_deliver_routing` |
| Version | Active by default; explicit `versionId` must belong and be `active`/`published` | `404 not_found` / `400 invalid_template_params` (draft) |
| Template | `enabled = true` with active version | `400 email_template_disabled` |
| Attachment PDF | Enabled workspace template + active version (and valid pin) | `400 attachment_pdf_not_published` |
| Routing rules | ≤ 50 per workspace; `random_pool` ≥ 2 channels; `single` exactly 1 | `409 routing_rule_limit_exceeded` / `400 invalid_routing_rule_params` |
| Channel / rule deletion | Blocked while referenced by any non-deleted email template (or rule for channels) | `409 mail_channel_in_use` / `409 routing_rule_in_use` |
| Idempotency-Key | ≤ 128 chars; 24 h replay; identical payload required | `400 invalid_render_params`, `409 idempotency_key_payload_mismatch`, `409 idempotency_key_in_progress` |

## 4. Rate limits and retention

| Scope | Limit | Error / notes |
| --- | --- | --- |
| Workspace data-plane RPM (`/api/v1/*`) | Free 20 / Pro 45 / Business 90 per 60 s sliding window | `429 rate_limit_exceeded` with `retryAfterSecs`, `limitRpm`, `billed: false`, `Retry-After` |
| Console `test-deliver` preview | 60 / minute / workspace | `429 preview_rate_limit_exceeded` (`retryAfterSecs`, `billed: false`) |
| Console `test-deliver` send | 30 / hour / workspace | `429 preview_rate_limit_exceeded` |
| Console version diff | 60 / minute / workspace | `429 rate_limit_exceeded` |
| Console channel test email | 10 / hour / workspace and 3 / minute / channel | `429 mail_test_rate_limit_exceeded` |
| Console DNS verification | 10 / minute / channel | `429 dns_verify_rate_limit_exceeded` |
| Idempotency records | 24 hours | Replay is free |

## 5. Quota semantics

- Quota is tracked per monthly workspace period with two-phase reserve → commit/release.
- Successful delivery commits `1 + unique cc` email credits plus `1` PDF per **active (non-skipped)** attachment slot (`attachments[slot].data != {}`).
- Batch reserves `sum(active PDFs across all recipients)` and `sum(1 + unique cc)` email credits, and settles per successfully sent recipient, releasing the rest.
- Any synchronous failure before provider acceptance releases the reservation (`billed = {pdf: 0, email: 0}`).
- A `250 OK` commits the charge; later hard bounces/complaints do **not** refund quota.
- Insufficient quota at submission → `429 quota_exceeded` (`metric: "email" | "pdf"`, `upgradeUrl`, `billed: false`).

## 6. Validation stages

| Stage | What is checked |
| --- | --- |
| Request-shape (all JSON endpoints) | JSON syntax, `Content-Type: application/json`, required body fields, types, default 2 MiB body limit |
| Create / Draft update | Plan gate; name/description; subject; bodyFormat; bodyContent byte size; interpolation; email variable schema; slot normalization (no duplicates rejected); email `sampleData` object + size; changelog; routing binding (create); PDF enabled + active + pin; draft status (update) |
| Draft create (`POST .../versions`) | Direct mode: same as update; clone mode: source not draft, dropped invalid attachments |
| Console publish | Draft status; RBAC; routing binding present; PDF enabled/active/pin; email schema compilation; version promotion |
| Deliver submission (`POST /api/v1/deliver*`) | Key scope + plan + RPM; idempotency; addresses; template enabled + active; route preflight; email `data` schema; slot-ordered `attachments[]` count + `pdfTemplateId` match; each non-skipped slot's PDF schema (`TempOnly`); object storage; atomic quota reservation |
| Worker execution | Template/PDF/version still valid; render active slots only (page cap, 18 MiB, `TempOnly`); route preflight (BYO filter); send + failover; exact per-recipient settlement |

## 7. Error codes

### 7.1 Auth, plan, limits

| HTTP | `error` | Cause | Fix / extras |
| ---: | --- | --- | --- |
| 401 | `unauthorized`, `invalid_api_key`, `api_key_revoked`, `api_key_expired` | Missing/malformed bearer, unknown/revoked/expired key | Use an active key from the console |
| 403 | `insufficient_scope` | Missing endpoint scope | Add `requiredScope` (`templates:read`, `templates:write`, `email`, `logs:read`) |
| 403 | `plan_email_not_supported` | Free workspace calls email endpoints or creates email key | Upgrade to Pro/Business (`upgradeUrl`) |
| 429 | `rate_limit_exceeded` | Workspace RPM exceeded | Wait `retryAfterSecs` / `Retry-After` |
| 429 | `quota_exceeded` | Monthly PDF or email quota exhausted | Reduce active slots/recipients or upgrade (`metric`, `upgradeUrl`, `billed: false`) |
| 429 | `preview_rate_limit_exceeded` | Console `test-deliver` rate limit exceeded | Wait `retryAfterSecs` |

### 7.2 Template, schema, and delivery errors

| HTTP | `error` | Cause | Fix / extras |
| ---: | --- | --- | --- |
| 400 | `invalid_template_params` | Content/param validation failure: sizes, unclosed `{{`, `{{{` in html/markdown, invalid email variable spec/type, invalid slot `filenameRule`, invalid routing binding, draft `versionId` on delivery | Fix the field named in `message` |
| 400 | `invalid_mail_channel_params` | Invalid email address in `to`/`cc`/`replyTo` | Fix the address |
| 400 | `invalid_render_params` | `Idempotency-Key` > 128 chars | Use ≤ 128 chars |
| 400 | `attachment_pdf_not_published` | Attached PDF template missing/disabled/no active version, or invalid `pdfVersionId` | Enable/publish the PDF template or fix the pin |
| 400 | `recipient_limit_exceeded` | More than 50 unique `cc` (`to + cc > 51`) | Reduce `cc` or use batch (`maxCc: 50`) |
| 400 | `batch_limit_exceeded` | `recipients` exceeds `max_batch_size` | Split batch or upgrade |
| 400 | `email_template_disabled` | Template unlaunched or disabled | Publish and enable in console |
| 400 | `email_template_has_no_active_version` | Enable attempted before publish / defensive fallback | Publish a version first |
| 400 | `email_template_routing_required` | Publish without a channel/rule binding | Bind routing in console |
| 400 | `invalid_deliver_routing` | Both `channelId` and `routingRuleId` set | Pass at most one |
| 400 | `mail_channel_not_configured` / `mail_channel_disabled` / `mail_channel_dns_not_verified` / `mail_channel_circuit_broken` | Route target missing, paused, unverified, or circuit-broken | Fix channel/rule in console or use a healthy BYO channel |
| 404 | `not_found` | Template/version/job missing or cross-workspace | Re-list and check IDs |
| 409 | `draft_already_exists` | Draft exists or clone source is draft | Update existing draft or publish/delete in console |
| 409 | `template_version_not_draft` | `PUT` on non-draft version | Target draft version |
| 409 | `idempotency_key_payload_mismatch` | Same key with different body | Use identical payload or new key |
| 409 | `idempotency_key_in_progress` | Same key still running | Wait `retryAfterSecs` (2) |
| 422 | `schema_validation_failed` | Email `data.*` or per-slot `attachments[slot].data.*` validation failure; also `invalid_attachments_length`, `attachment_template_mismatch`, `invalid_type`, `temp_asset_protocol_forbidden` | Fix reported `fields[]` (≤ 50, `index` on batch); 0 quota |
| 503 | `service_unavailable` | Object storage unconfigured for async payloads | Retry once storage is configured |

### 7.3 Job-level and per-recipient error codes

| `errorCode` | Cause | Billed? |
| --- | --- | --- |
| `email_template_disabled`, `not_found`, `invalid_template_params`, `attachment_pdf_not_published` | Template/PDF/version changed after submission | No |
| `attachments_size_exceeded` | Combined rendered PDFs > 18 MiB | No |
| `page_limit_exceeded` | Attachment exceeded 100 pages (async) / 50 pages (test-send) | No |
| `temp_asset_protocol_forbidden` / `asset_not_found` | Unsupported dynamic image ref in slot `data` | No |
| `mail_channel_disabled` / `mail_channel_dns_not_verified` / `mail_channel_not_configured` | Channel unavailable or `managed_domain`-only route | No |
| `smtp_recipient_rejected` / `mail_payload_too_large` | Non-failover upstream rejection | No |
| `worker_max_retries_exceeded` / `job_watchdog_timeout` | Retries exhausted or idle > 60 min | Only already-sent items |
| `smtp_hard_bounce` | Post-`250 OK` bounce webhook | **Yes — not refunded** |

### 7.4 Raw HTTP request-shape errors (plain text)

Malformed JSON (`400`), wrong/missing `Content-Type` (`415`), missing required body fields or wrong types (`422`), and body > ~2 MiB (`413`) return plain text before the handler runs (no `error`/`requestId` JSON envelope). MCP wraps these as `http_<status>`.

## 8. Idempotency and retries

- `Idempotency-Key` (≤ 128 chars, 24 h replay) on `POST /api/v1/deliver` and `POST /api/v1/deliver/batch` hashes the canonical request body (including per-slot `attachments`).
- Reuse the identical key and body when retrying a billable submission; generate a new key for a logically new delivery.
- On `429`, honor `retryAfterSecs` / `Retry-After`.
