# PDFPost API / MCP Examples

Copy-ready request bodies, curl scripts, MCP JSON-RPC bodies, and error samples for the `pdfpost-api` skill. All IDs (`K7mN2pQ9xR4`, `V2xY5zA8bC3`, `E6fG1hI4jK9`, `J9kL4mN7pQ2`, ...) are **fake placeholders**; all keys are represented by the `PDFPOST_API_KEY` env var (`ppk_...`). Never paste a real key into a file, chat, or log.

## Setup

```bash
export PDFPOST_API_KEY='ppk_...'                 # 47 chars; create in https://dash.pdfpost.app (Settings > API Keys)
# Optional:
export PDFPOST_API_BASE_URL='https://api.pdfpost.app/api/v1'   # default
export PDFPOST_MCP_URL='https://mcp.pdfpost.app/api/mcp'       # default
```

Scripts require `curl` (and optionally `python3` to pretty-extract `jobId`/`downloadUrl`/preview pages; they still work without it). They write response artifacts (`*-response.json`, `CI-2026-0812.pdf`, ...) into the **current directory**; run them in a scratch directory and do not commit responses containing presigned URLs. The `downloadUrl` values in artifact/ZIP responses are short-lived bearer credentials — do not log or share them.

> **Request-size note:** the documented batch payload limit is 32 MiB and the MCP transport allows 36 MiB, but the Open API server currently enforces a default **~2 MiB** JSON body limit. Bodies above ~2 MiB return HTTP `413` (MCP `http_413`). The examples here are small; for real batches split `data`/`recipients` so each request body stays well under ~2 MiB.

> The render/deliver `data` in these examples matches the **official `commercial-invoice` library template's variables** (`invoiceNo`, `issueDate`, `currency`, `shipper.name`, `consignee.name`, `consignee.taxId`, `items[].desc/qty/unitPrice`). For any other template, read `inputSchema` via `get_pdf_template` / `GET /templates/{id}` first and adjust `data`. The draft PDF/email examples define their own variables so they are self-consistent.

## HTTP curl scripts

| Script | What it does | Scope / plan | Notes |
| --- | --- | --- | --- |
| [01-get-workspace.sh](01-get-workspace.sh) | `GET /workspace` | `workspace:read` | Start here: plan, quota, entitlements, key scopes. |
| [02-validate.sh](02-validate.sh) | `POST /validate` | `render` or `templates:read` | Free dry run; 0 quota; no audit. |
| [03-render-stream.sh](03-render-stream.sh) | `POST /render` with `output:"stream"` | `render` | `200 application/pdf`; 1 PDF quota; uses `Idempotency-Key`; saves `CI-2026-0812.pdf`. |
| [04-render-artifact.sh](04-render-artifact.sh) | `POST /render` with `output:"artifact"` | `render` | `200` JSON with 15-min `downloadUrl` (artifact 24 h); downloads it. |
| [05-create-batch-token.sh](05-create-batch-token.sh) | `POST /render/batch-token` | `render` | WebP upload slots; 60/min; token 900 s; PUT URL 120 s. |
| [06-render-batch.sh](06-render-batch.sh) | `POST /render/batch` | `render` | `202` + `jobId` + `statusUrl`; ZIP; per-item billing; idempotency key. |
| [07-get-job.sh](07-get-job.sh) | `GET /jobs/{jobId}` | `render` / `email` by job type | Poll with backoff; usage `./07-get-job.sh <jobId>`. |
| [08-deliver.sh](08-deliver.sh) | `POST /deliver` | `email` + Pro/Business | `202` + `jobId` + `pollUrl` + `estimatedAttachments`; email-only `data` + slot-ordered `attachments`. |
| [09-deliver-batch.sh](09-deliver-batch.sh) | `POST /deliver/batch` | `email` + Pro/Business | `202` + `jobId` + `total` + `pollUrl`. |
| [10-draft-create-pdf.sh](10-draft-create-pdf.sh) | `POST /templates` | `templates:write` | `201` unlaunched template + initial draft; publish/enable only in console. |
| [11-draft-update-pdf.sh](11-draft-update-pdf.sh) | `PUT /templates/{id}/versions/{version_id}` | `templates:write` | Full replacement; `layout` + `variables` required; `computed:null` clears. Uses `PDF_TEMPLATE_ID`/`PDF_DRAFT_VERSION_ID` env overrides. |
| [12-preview-pdf-draft.sh](12-preview-pdf-draft.sh) | `POST /templates/{id}/versions/{version_id}/preview` | `templates:read` | SVG only; 0 PDF quota; 30/hour; writes `preview-page-*.svg`. |
| [13-draft-create-email.sh](13-draft-create-email.sh) | `POST /email-templates` | `templates:write` + Pro/Business | `201` unlaunched email template + initial draft (unbound). |
| [14-draft-update-email.sh](14-draft-update-email.sh) | `PUT /email-templates/{id}/versions/{version_id}` | `templates:write` + Pro/Business | Full replacement; omitted `attachments`/`sampleData`/`changelog` are cleared. Uses `EMAIL_TEMPLATE_ID`/`EMAIL_DRAFT_VERSION_ID` env overrides. |
| [15-error-handling.sh](15-error-handling.sh) | Retry pattern for a billed `POST /render` | `render` | Reuses one `Idempotency-Key`; honors `Retry-After`; handles 409/422/5xx; explains 4xx. |
| [16-mcp-raw-call.sh](16-mcp-raw-call.sh) | Raw MCP JSON-RPC POST | any | `./16-mcp-raw-call.sh mcp-tools-list.json` (default `mcp-initialize.json`). |

Each script fails non-zero on a non-success HTTP status and prints the response body, so you can see the error code and `requestId`.

## Request body files

| File | Used by | Notes |
| --- | --- | --- |
| [validate-request.json](validate-request.json) | `02-validate.sh`, `POST /validate`, MCP `validate_render` | `data` object (or non-empty array for batch validation). |
| [render-request-stream.json](render-request-stream.json) | `03-render-stream.sh`, `15-error-handling.sh` | `output:"stream"`; `filename` is sanitized to ≤120 chars incl. `.pdf`. |
| [render-request-artifact.json](render-request-artifact.json) | `04-render-artifact.sh` | `output:"artifact"`; `downloadUrl` returned in the response. |
| [render-batch-request.json](render-batch-request.json) | `06-render-batch.sh` | 2 records; `filename` = ZIP name (≤120 chars output); `filenameRule` ≤240 chars. |
| [batch-token-request.json](batch-token-request.json) | `05-create-batch-token.sh` | Static `image/webp` or `image/svg+xml`; `contentLength` 1..=5242880 (5 MiB). |
| [deliver-request.json](deliver-request.json) | `08-deliver.sh` | Single recipient; email-only `data` + slot-ordered `attachments` (`pdfTemplateId`, `data`). |
| [deliver-batch-request.json](deliver-batch-request.json) | `09-deliver-batch.sh` | Two recipients; per-recipient email-only `data` + per-recipient `attachments` (no top-level `attachments`). |
| [draft-create-pdf-request.json](draft-create-pdf-request.json) | `10-draft-create-pdf.sh` | Minimal valid Scene JSON layout (`unit/page/fonts/pages`), variables, sampleData; `category:"logistics"`. |
| [draft-update-pdf-request.json](draft-update-pdf-request.json) | `11-draft-update-pdf.sh` | Full replacement: complete `layout` + `variables`, `computed:null`, `sampleData`, `changelog`. |
| [draft-create-email-request.json](draft-create-email-request.json) | `13-draft-create-email.sh` | Email variables `customerName`/`invoiceNo`; no attachments. |
| [draft-update-email-request.json](draft-update-email-request.json) | `14-draft-update-email.sh` | Full replacement with one attachment slot (`pdfTemplateId` + `filenameRule`). The attachment PDF must be enabled with an active version; the example references the fake `K7mN2pQ9xR4`. |

> Draft-only boundary: `POST /templates` / `POST /email-templates` create `unlaunched` templates with an initial draft. **No** endpoint here publishes, enables, disables, deletes, duplicates, or rebinds routing; a human must do those in the console. `11`/`14` require an existing draft version id (set `PDF_TEMPLATE_ID` / `PDF_DRAFT_VERSION_ID` or `EMAIL_TEMPLATE_ID` / `EMAIL_DRAFT_VERSION_ID`); the defaults are fake examples and will return `404` against a real account unless those IDs exist.

## MCP JSON-RPC bodies

POST any of these to `https://mcp.pdfpost.app/api/mcp` (or `${PDFPOST_MCP_URL}`) with:

```http
Authorization: Bearer $PDFPOST_API_KEY
Content-Type: application/json
Accept: application/json, text/event-stream
```

Use `./16-mcp-raw-call.sh <file>` to send one. The endpoint is stateless (no `Mcp-Session-Id`); each POST is self-contained. Supported protocol versions include `2025-11-25`, `2025-06-18`, `2025-03-26`, `2024-11-05`, `2024-10-07`; `mcp-initialize.json` uses `2025-06-18`.

| File | Tool | Notes |
| --- | --- | --- |
| [mcp-initialize.json](mcp-initialize.json) | — (`initialize`) | Returns `serverInfo` (`pdfpost-mcp` / `PDFPost` / `0.1.0`) and `instructions`. |
| [mcp-tools-list.json](mcp-tools-list.json) | — (`tools/list`) | Returns 28 tools with strict `inputSchema` + annotations. |
| [mcp-tools-call-validate.json](mcp-tools-call-validate.json) | `validate_render` | Free dry run; `render` or `templates:read`. |
| [mcp-tools-call-create-batch-token.json](mcp-tools-call-create-batch-token.json) | `create_render_batch_token` | Returns `batchToken` + `slots[]`. |
| [mcp-tools-call-render-stream.json](mcp-tools-call-render-stream.json) | `render_pdf` | `output:"stream"` → embedded `application/pdf` resource inside `result.content`. |
| [mcp-tools-call-render-artifact.json](mcp-tools-call-render-artifact.json) | `render_pdf` | `output:"artifact"` + `idempotencyKey` → R2 `downloadUrl` in `structuredContent` + `resource_link`. |
| [mcp-tools-call-render-batch.json](mcp-tools-call-render-batch.json) | `render_pdf_batch` | `202` body in `structuredContent` (`jobId`, `statusUrl`, ...). |
| [mcp-tools-call-deliver.json](mcp-tools-call-deliver.json) | `deliver_email` | `202` body (`jobId`, `pollUrl`, `estimatedAttachments`). |
| [mcp-tools-call-create-pdf-draft.json](mcp-tools-call-create-pdf-draft.json) | `create_pdf_template` | Same payload as `draft-create-pdf-request.json`; creates unlaunched template + draft. |
| [mcp-tools-call-update-pdf-draft.json](mcp-tools-call-update-pdf-draft.json) | `update_pdf_template_draft` | Full replacement; `templateId`/`versionId` fake defaults. |
| [mcp-tools-call-get-job.json](mcp-tools-call-get-job.json) | `get_job` | Poll an async job. |

Notes:

- MCP tool names are bare on the wire (`render_pdf`); harnesses display them as `mcp__pdfpost__render_pdf` when the server key is `pdfpost`.
- Optional MCP arguments are **not nullable**: omit them instead of sending `null` (only `computed` accepts `null`). The HTTP API is more lenient with `null` optional fields.
- MCP schemas are strict: unknown arguments are rejected before any upstream call. API request DTOs generally ignore unknown fields, so typos can silently do nothing — check field names against the examples/references.
- `result.isError: true` is a normal tool failure (the session stays usable); HTTP 200 does **not** mean the tool succeeded. See [error sample](#error-samples).

## Error samples

| File | What it shows |
| --- | --- |
| [error-429-response.json](error-429-response.json) | Open API `429 rate_limit_exceeded` body: `retryAfterSecs`, `limitRpm`, `billed:false`; the HTTP response also carries `Retry-After` and `X-RateLimit-*`. |
| [error-422-response.json](error-422-response.json) | Open API `422 schema_validation_failed` body: `billed:false`, `fields[]` with `{path, code, error}`. |
| [mcp-tool-error-result.json](mcp-tool-error-result.json) | Full JSON-RPC `tools/call` result for a tool failure: `result.isError:true`, `structuredContent` (upstream error + `httpStatus` + `requestId` + `rateLimit` + `hint`), `content[0].text`, `_meta.pdfpost`. |

Useful workflows:

- **Before any draw on quota:** `01-get-workspace.sh` → `02-validate.sh` → `03-render-stream.sh` or `04-render-artifact.sh`. Retry billed calls with `15-error-handling.sh` (same idempotency key + payload).
- **Batch render:** `06-render-batch.sh` → poll `07-get-job.sh <jobId>` with backoff → fetch the fresh ZIP `downloadUrl` before it expires (24 h object).
- **Drafts:** `10-draft-create-pdf.sh` → `11-draft-update-pdf.sh` (full replacement) → `12-preview-pdf-draft.sh` → human publishes/enables in the console → render/deliver. Email: `13-draft-create-email.sh` → `14-draft-update-email.sh` → human publishes/enables → `08-deliver.sh` / `09-deliver-batch.sh` → `07-get-job.sh <jobId>`.
- **MCP verification:** `./16-mcp-raw-call.sh mcp-initialize.json`, then `./16-mcp-raw-call.sh mcp-tools-list.json`, then a `tools/call` such as `mcp-tools-call-validate.json`.

For the full contracts, parameter constraints, error matrix, and retry rules, see [../SKILL.md](../SKILL.md) and the [references](../references/).
