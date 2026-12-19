# Authentication, API Keys, Scopes, and Source Attribution

> **When to read this:** when creating or revoking a key, deciding which scopes an integration needs, debugging `401`/`403` auth or plan errors, configuring auth headers or credential references in an MCP client, or checking how PDFPost attributes calls to `api` / `agent` / `console`.

## Key format and lifecycle

| Property | Value |
| --- | --- |
| Format | `ppk_` + **43 base64url characters** (256-bit CSPRNG secret) = **47 characters total** (`ppk_[A-Za-z0-9_-]{43}`) |
| Masked prefix (stored/displayed) | 16 chars: `ppk_` + first 4 + `....` + last 4, e.g. `ppk_gb23....35ah` |
| Server storage | SHA-256 hash only (`key_hash`); plaintext is never persisted |
| Plaintext availability | Returned **once** in the `201 Created` response of `POST /api/settings/api-keys` as `plainKey`; never returned by list/detail |
| Expiry (`expiresIn`) | One of `"never"`, `"30d"`, `"90d"`, `"365d"` (required on create) |
| Active key cap | **50** active (unrevoked, unexpired) keys per workspace → `409 api_key_limit_exceeded` with `maxActiveKeys: 50` |
| Revocation | Soft revoke (`revoked_at`); idempotent `200`; cache eviction across nodes |
| Workspace scope | A key belongs to one workspace and can only access that workspace's resources; cross-workspace IDs return `404 not_found` |
| Status values (list) | `active`, `expired`, `revoked` |

## Where keys are created and revoked (console control plane)

API keys are managed **only** in the PDFPost console (`https://dash.pdfpost.app`, **Settings → API Keys**). The control plane is **not** part of `/api/v1/*` and does not accept `ppk_` API keys — it uses the console session (`pdfpost_session` cookie + same-origin CSRF + RBAC).

| Endpoint | RBAC | Notes |
| --- | --- | --- |
| `GET /api/settings/api-keys` | Owner / Admin / Member (read-only) | Returns `meta {apiBaseUrl, rateLimitRpm, allowEmailScope, requiredScopes, availableScopes, activeCount, maxActiveKeys, canManage}` and masked items sorted `active → expired → revoked`, then `createdAt DESC`; up to 50 items, no pagination. |
| `POST /api/settings/api-keys` | Owner / Admin | Body `{name, scopes, expiresIn}`. `name` 1..=80 after trim; `scopes` non-empty, only the 7 allowed values, `workspace:read` auto-added, at least one business scope, normalized order; Free + `email` → `403 plan_email_not_supported`. Returns `201` with `plainKey` once. |
| `DELETE /api/settings/api-keys/:id` | Owner / Admin | Soft revoke; `200 {id, status:"revoked", revokedAt}`; idempotent; unknown/cross-workspace → `404 not_found`. |

- **Agents cannot create keys, workspaces, channels, or routing rules.** If a tool call fails because the key is missing a scope, tell the user which scope to add in **Settings → API Keys**; do not ask them to paste the key.
- `GET /api/settings/api-keys` `meta.requiredScopes` is `["workspace:read"]`; `availableScopes` is the canonical 7-scope array.

## Sending the key

| Surface | Preferred | Fallback | Notes |
| --- | --- | --- | --- |
| Open API `/api/v1/*` | `Authorization: Bearer ppk_...` | None | Only `Authorization` is read. `X-PDFPost-API-Key` is **not** accepted on the Open API. |
| MCP `POST /api/mcp` | `Authorization: Bearer ppk_...` | `X-PDFPost-API-Key: ppk_...` | `Authorization` wins when both are present; if `Authorization` is present but malformed/non-Bearer, the request is rejected with `401` (no fallback). |
| Console | Session cookie + CSRF | — | Never accepted by `/api/v1/*` or MCP. |

- On the MCP endpoint, auth is checked **before** JSON-RPC: a missing/malformed key returns HTTP `401` with `WWW-Authenticate: Bearer realm="pdfpost-mcp"` and JSON `{error:"unauthorized", message}`. That is an HTTP-layer failure, not an MCP tool error.
- The MCP server validates the key shape (`ppk_` + 43 base64url, 47 chars, no whitespace), then forwards it upstream as `Authorization: Bearer ...` in memory. Unknown/revoked/expired/scope/plan errors come back from the upstream API as MCP tool errors (`isError: true`), not HTTP 401.
- There is **no OAuth**, no token refresh, no browser authorization flow, and no API-key-in-URL scheme. Do not configure `oauth`, `auth`, `command`, or `args` in MCP clients.
- Treat the key as a secret: send it only in headers over HTTPS. Do not put it in query strings, logs, error reports, repositories, screenshots, or chat.

## The 7 scopes

Canonical order: `workspace:read → workspace:overview → render → email → templates:read → templates:write → logs:read`. A key must contain at least one business scope; `workspace:read` is always injected and is also enforced by a DB constraint (`cardinality(scopes) >= 2` and `workspace:read = ANY(scopes)`). `workspace:read` alone returns `400 invalid_api_key_params`.

| Scope | Grants | Endpoints | MCP tools |
| --- | --- | --- | --- |
| `workspace:read` (always included) | Workspace handshake, plan, quota, entitlements, key identity/scopes | `GET /api/v1/workspace` | `get_workspace` |
| `workspace:overview` | Overview KPIs, trend, source split, alerts, mail-channel health, template counts | `GET /api/v1/overview` | `get_overview` |
| `render` | Sync render, batch render, batch-token, validation (alternative), batch-render job reads | `POST /api/v1/render`, `POST /api/v1/render/batch`, `POST /api/v1/render/batch-token`, `POST /api/v1/validate` (OR `templates:read`), `GET /api/v1/jobs/{job_id}` when `jobType=batch_render` | `render_pdf`, `render_pdf_batch`, `create_render_batch_token`, `validate_render` (OR), `get_job` (batch_render) |
| `email` | Single/batch email delivery and delivery job reads (+ Pro/Business) | `POST /api/v1/deliver`, `POST /api/v1/deliver/batch`, `GET /api/v1/jobs/{job_id}` when `jobType` is `single_deliver`/`batch_deliver` | `deliver_email`, `deliver_email_batch`, `get_job` (delivery) |
| `templates:read` | PDF/email template discovery, details, versions, version content, SVG preview, validation (alternative) | `GET /api/v1/templates`, `GET /api/v1/templates/{id}`, `GET /api/v1/templates/{id}/versions`, `GET /api/v1/templates/{id}/versions/{version_id}`, `POST /api/v1/templates/{id}/versions/{version_id}/preview`, `GET /api/v1/email-templates`, `GET /api/v1/email-templates/{id}`, `GET /api/v1/email-templates/{id}/versions`, `GET /api/v1/email-templates/{id}/versions/{version_id}`, `POST /api/v1/validate` (OR `render`) | `list_pdf_templates`, `get_pdf_template`, `list_pdf_template_versions`, `get_pdf_template_version`, `preview_pdf_template_version`, `list_email_templates`, `get_email_template`, `list_email_template_versions`, `get_email_template_version`, `validate_render` (OR) |
| `templates:write` | Create PDF/email templates (unlaunched + initial draft); create/update **draft** versions only | `POST /api/v1/templates`, `POST /api/v1/templates/{id}/versions`, `PUT /api/v1/templates/{id}/versions/{version_id}`, `POST /api/v1/email-templates`, `POST /api/v1/email-templates/{id}/versions`, `PUT /api/v1/email-templates/{id}/versions/{version_id}` | `create_pdf_template`, `create_pdf_template_version`, `update_pdf_template_draft`, `create_email_template`, `create_email_template_version`, `update_email_template_draft` |
| `logs:read` | Recent per-template audit logs (capped at 100, plan retention) | `GET /api/v1/templates/{id}/logs`, `GET /api/v1/email-templates/{id}/logs` | `get_pdf_template_logs`, `get_email_template_logs` |

Important scope rules:

- **`validate` is a two-scope endpoint**: `POST /api/v1/validate` / `validate_render` is allowed with `render` **or** `templates:read`. Both docs and MCP tool description say so; the API calls `authenticate_bearer_any_scope(&["render","templates:read"])`. The `requiredScope` reported in a `403` for validate is the literal string `"render or templates:read"`.
- **`preview` needs `templates:read`**, not `render`. `render` alone cannot preview a draft.
- **`get_job` is scope-checked by job type**: authentication accepts either `render` or `email`; then the handler requires `render` for `batch_render` and `email` for `single_deliver`/`batch_deliver`, otherwise `403 insufficient_scope` with that `requiredScope`. There is no `jobs:read` scope.
- **`templates:write` never grants publish/enable/disable/delete/duplicate** or metadata edits, and never grants rendering or delivery.
- Scope checks are per endpoint; `workspace:read` does not imply access to other resources.
- Missing scope → `403 insufficient_scope` with `{requiredScope: "<scope>"}` (and `billed: false` is not added for this error). Add the reported scope to the key in the console.

## Plan gating

| Surface | Required plan | Free behaviour |
| --- | --- | --- |
| Email template endpoints: `GET/POST /api/v1/email-templates`, `GET/…/{id}`, `GET/…/{id}/versions`, `POST/…/{id}/versions`, `GET/PUT /…/{id}/versions/{version_id}`, `GET/…/{id}/logs` | `allowEmailDelivery = true` (Pro or Business) | `403 plan_email_not_supported` with `upgradeUrl: "/app/billing"` |
| Delivery: `POST /api/v1/deliver`, `POST /api/v1/deliver/batch` | Pro or Business | `403 plan_email_not_supported` |
| Creating an API key with `email` scope (console control plane) | Pro or Business | `403 plan_email_not_supported` with `upgradeUrl` |
| `get_job` for a delivery job | Scope `email` required; delivery jobs can only be created on Pro+ | Current code does not re-check `allowEmailDelivery` on `GET /jobs/{job_id}`; it authenticates with `render` or `email` and enforces the matching job-type scope. A workspace that downgrades after creating a job can still poll it with an `email`-scoped key. |
| PDF template reads/drafts, preview, validate, render, batch, batch-token, workspace, overview | No plan gate (quota / template-count limits still apply) | Allowed on Free |

- Free workspaces receive `null` email-related fields on `/api/v1/overview` (`email`, `emailSources`, `mailChannelSummary`, `topTemplates[].linkedEmailCount`, `templateCounts.email`); `trend[].email` is `0`.
- A key that already has the `email` scope keeps it if the workspace downgrades to Free, but all email data-plane endpoints are blocked in real time by the plan gate. Create a fresh key or upgrade to restore.
- Gate order nuance: delivery endpoints check the email entitlement during authentication (before the RPM limiter) and again in the handler. Email template read/write handlers authenticate, apply the RPM limiter, then return `plan_email_not_supported`; so on those endpoints a missing scope (`403 insufficient_scope`) or an exceeded RPM (`429`) can appear before the plan error. On Free, `plan_email_not_supported` is the expected result for an `email`-scoped key with valid scope and available rate budget.

## Authentication pipeline and order

Every `/api/v1/*` request passes a short-circuit pipeline in this order (`pdfpost-api/src/api_keys.rs`):

1. **Header parse** — missing header or non-`Bearer` scheme → `401 unauthorized`; token not `ppk_` + 43 chars (47 total) → `401 unauthorized` ("Malformed API key format.").
2. **SHA-256 lookup** (moka cache → PG) — unknown key → `401 invalid_api_key`.
3. **Revocation / workspace** — `revoked_at IS NOT NULL` or workspace soft-deleted → `401 api_key_revoked`.
4. **Expiry** — `expires_at <= now()` → `401 api_key_expired`.
5. **Endpoint scope** — missing required scope → `403 insufficient_scope` + `requiredScope`.
6. **Email plan gate** (delivery endpoints) — Free → `403 plan_email_not_supported` + `upgradeUrl`.
7. **Workspace RPM limiter** — 60 s sliding window by plan; over → `429 rate_limit_exceeded` with `retryAfterSecs`, `limitRpm`, `billed: false`, `Retry-After`.
8. **Allow** — handler runs; `last_used_at` is updated asynchronously (throttled ~5 min).

Workspace/overview/template handlers then perform their own plan checks where applicable, and all data-plane responses carry `X-Request-Id`, `Cache-Control: no-store, private`, and `X-RateLimit-*`.

## Source attribution (`source`)

PDFPost records where each call came from (`api` / `agent` / `console`) for audit logs and the overview's three-source breakdown. Attribution is not authentication and cannot grant access.

| Caller | Detection | Recorded `source` |
| --- | --- | --- |
| MCP server | MCP always sets `X-PDFPost-Source: mcp` and `User-Agent: PDFPost-MCP/<version>` on upstream requests | `agent` |
| Agent / automation calling REST directly | Send `X-PDFPost-Source: agent` or `X-PDFPost-Source: mcp` (case-insensitive; legacy header `X-BillQuote-Source` is also recognized), or a `User-Agent` containing `PDFPost-MCP` / `PDFPost-Agent` (case-insensitive) | `agent` |
| Any other API-key request (plain REST, n8n, Zapier, scripts) | No agent header/UA | `api` |
| Console cookie session | Console session auth | `console` |

- `X-PDFPost-Source` is an optional header on the Open API. Allowed documented values are `mcp`, `agent`, `api`; the API treats `mcp`/`agent` as `agent` and everything else falls through to `api` (or UA detection). Do not use the legacy `X-BillQuote-Source` in new integrations.
- Template logs include a `source` field (`api | agent | console`) and `apiKeyPrefix`; `/api/v1/overview` returns `pdfSources` / `emailSources` counts. `get_overview` / `GET /overview` can filter breakdowns by source.
- MCP clients must **not** set `X-PDFPost-Source` themselves; the server overwrites it. If you need `agent` attribution for direct REST, set it per request.

## Request and response headers

**Open API request headers**

| Header | Required | Notes |
| --- | --- | --- |
| `Authorization` | Yes | `Bearer ppk_...` (exactly one space is typical; `Bearer`/`bearer` accepted). |
| `Content-Type: application/json` | For JSON bodies | Required by `POST`/`PUT` endpoints with bodies. |
| `Accept` | Optional | `application/pdf` for `output: "stream"`; `application/json` otherwise. |
| `Idempotency-Key` | Optional | `POST /render`, `/render/batch`, `/deliver`, `/deliver/batch`; 1..=128 chars; 24 h window. |
| `X-PDFPost-Source` | Optional | `agent` or `mcp` for agent attribution; `api` is the default. |

**Open API response headers**

| Header | When | Notes |
| --- | --- | --- |
| `X-Request-Id` | All `/api/v1/*` responses and errors | Use it with support/audit correlation; MCP surfaces it in tool results and errors. |
| `Cache-Control: no-store, private` | All data-plane responses | Never cache API responses. |
| `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset` | All data-plane responses | `Reset` is seconds until the window resets. |
| `Retry-After` | `429` responses that include `retryAfterSecs` | Seconds. `rate_limit_exceeded` and `preview_rate_limit_exceeded`; also other errors with `retryAfterSecs` such as `idempotency_key_in_progress` (`2`). |
| `Content-Disposition`, `X-Template-Version-Id`, `X-Render-Ms`, `X-Page-Count`, `X-Pdf-Bytes`, `X-Billed-Pdf`, `X-Idempotent-Replay` | `POST /render` (stream: all; artifact: all except `Content-Disposition`) | `X-Idempotent-Replay: true` on replayed renders (and `render/batch` 202 replays). |
| `WWW-Authenticate: Bearer realm="pdfpost-mcp"` | MCP HTTP `401` | Returned by the MCP endpoint before JSON-RPC; the Open API does not send it on auth errors. |

**MCP request headers (client → MCP)**

| Header | Required | Notes |
| --- | --- | --- |
| `Authorization: Bearer ppk_...` | Yes (or fallback) | MCP validates the 47-char format, then forwards upstream. |
| `X-PDFPost-API-Key: ppk_...` | Fallback | Only when `Authorization` is absent. |
| `Content-Type: application/json` | POST | JSON-RPC body. |
| `Accept: application/json, text/event-stream` | Recommended | The server responds with JSON (`enableJsonResponse: true`); SSE is not offered. |
| `Origin` | Browser clients only | Any `Origin` is denied by default (`403 forbidden_origin`) unless allowlisted by the operator. CLI/harness clients omit it. |

MCP JSON responses generated by the service carry `Cache-Control: no-store` and `X-Content-Type-Options: nosniff` (plus `Vary: Origin` and CORS headers when an allowed origin is present); Next.js's built-in 404 page is the exception.

## Security rules for agents

1. **Never ask the user to paste an API key into the conversation.** Ask them to configure it in the harness (env var/credential) or in PDFPost console. Do not echo keys, auth headers, or `plainKey` anywhere.
2. **Prefer credential references over literals**:
   - DSH: `Authorization: 'Bearer ${credential:PDFPOST_API_KEY}'` **plus** `expandTemplates: true`; `REF` must match `[A-Za-z_][A-Za-z0-9_]*`. Resolution order: local credentials file (`~/.dsh/.credentials.yaml` `refs:`) → DSH start environment → project `.env` → `$DSH_HOME/.env`. Export env vars before starting DSH (start env is a snapshot). Without `expandTemplates`, the literal template string is sent and the upstream returns 401.
   - Claude Code: `$PDFPOST_API_KEY` / `${PDFPOST_API_KEY}` in `.mcp.json`; define it in the environment before launching.
   - Codex CLI: `bearer_token_env_var = "PDFPOST_API_KEY"` (or `env_http_headers`); `http_headers` only in a local, private, uncommitted config.
   - Cursor / Windsurf: `${env:PDFPOST_API_KEY}` (unset expands to empty string → 401).
   - VS Code: `inputs` (`promptString`, `password: true`) + `${input:pdfpost-api-key}`; new Copilot portable `.mcp.json` uses `${PDFPOST_API_KEY}`.
   - Cline: `headers` env interpolation is not documented; keep the settings file private and permission-restricted (`chmod 600`), never commit it.
3. **Least privilege and expiry**: give each integration only the scopes it needs; use `30d`/`90d` expiry where practical; use separate keys per environment/integration; revoke promptly in the console when compromised. Remember the 50-active-key cap.
4. **No OAuth/cookies**: the MCP server and Open API authenticate only with `ppk_` keys. Do not add `oauth`/`auth` config, do not send console cookies, and do not use browser sessions for API calls.
5. **Hosted MCP trust boundary**: the key is sent to `https://mcp.pdfpost.app` over TLS, forwarded in memory to the upstream API, not persisted or logged, and upstream redirects are rejected (`redirect: "error"`). If the key must not pass through the hosted service, call `https://api.pdfpost.app/api/v1` directly (still use `Authorization`).
6. **Presigned URLs are secrets too**: `downloadUrl` (artifacts and batch ZIPs) is a short-lived bearer capability needing no API key. Do not log, post, or forward it; fetch promptly. Do not construct or guess R2 URLs.
7. **Minimum data**: send only the fields the render/delivery needs; do not echo secrets or unnecessary PII into `data`, `sampleData`, changelogs, or error messages. Template logs/audit snapshots redact common sensitive keys, but that is not a guarantee.
8. **No key material in URLs, files, commits, screenshots, or chat.** If a key is exposed, tell the user to revoke it in the console and create a new one.

## Sources

- `architecture/apis/api_key.md` — control-plane contract, key format, RBAC, pipeline, source attribution, error table.
- `pdfpost-api/src/api_keys.rs` — constants (`API_KEY_PREFIX`, `API_KEY_SECRET_LEN=43`, `API_KEY_RAW_LEN=47`), `ALLOWED_SCOPES`, `REQUIRED_SCOPES`, normalization, `authenticate_bearer` / `authenticate_bearer_any_scope`, `api_key_limit_exceeded`, expiry parsing.
- `pdfpost-api/src/auth.rs` — console session, RBAC helpers; `src/lib.rs` — route registration (including `GET/POST /api/settings/api-keys` in the control plane, not `/api/v1`).
- `pdfpost-api/src/pdf_render.rs` — `detect_request_source`; `src/error.rs` — `unauthorized`, `invalid_api_key`, `api_key_revoked`, `api_key_expired`, `insufficient_scope`, `plan_email_not_supported`, `rate_limit_exceeded`.
- `pdfpost-api/src/overview.rs` — `/api/v1/workspace` response (`apiKey.scopes`) and `/api/v1/overview` three-source breakdown.
- `pdfpost-mcp/src/lib/api-key.ts` — `ppk_` regex and header extraction precedence; `src/app/api/mcp/route.ts` — 401 + `WWW-Authenticate`, CORS; `src/lib/mcp/api-client.ts` — upstream `Authorization`, `X-PDFPost-Source: mcp`, `User-Agent`, `redirect: 'error'`.
- `pdfpost-mcp/docs/clients.md` — credential references per client; `pdfpost-mcp/README.md` §5 (trust boundary).
- `architecture/apis/open_api.md` §1.1–§1.3 — 7 scopes, plan gating, source mapping, limits.
