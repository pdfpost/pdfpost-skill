# Draft Authoring & Render Workflows (Open API and MCP)

**When to read this:** you want copy-ready call sequences for discovering/reading templates,
creating a template or draft, updating a draft, previewing SVG, validating data, rendering, or
handling dynamic images — and the exact endpoint/tool/scope map.

Base URL: `https://api.pdfpost.app/api/v1`; MCP endpoint: `POST https://mcp.pdfpost.app/api/mcp`
(Streamable HTTP, stateless JSON responses). Auth: `Authorization: Bearer ppk_...` (placeholder; never
commit real keys). Console: `https://dash.pdfpost.app`. All IDs below are fake examples
(`K7mN2pQ9xR4`, `V9mN4pQ2xR7`).

## 1. Endpoint and MCP tool map

| # | Open API | MCP tool | Scope | Draft-safe? |
| ---: | --- | --- | --- | --- |
| 1 | `GET /templates` | `list_pdf_templates` | `templates:read` | read |
| 2 | `POST /templates` | `create_pdf_template` | `templates:write` | creates `unlaunched` + initial draft |
| 3 | `GET /templates/{id}` | `get_pdf_template` | `templates:read` | read |
| 4 | `GET /templates/{id}/logs` | `get_pdf_template_logs` | `logs:read` | read (≤ 100 rows) |
| 5 | `GET /templates/{id}/versions` | `list_pdf_template_versions` | `templates:read` | read (≤ 25) |
| 6 | `POST /templates/{id}/versions` | `create_pdf_template_version` | `templates:write` | creates draft (direct or clone) |
| 7 | `GET /templates/{id}/versions/{version_id}` | `get_pdf_template_version` | `templates:read` | read |
| 8 | `PUT /templates/{id}/versions/{version_id}` | `update_pdf_template_draft` | `templates:write` | replaces draft content |
| 9 | `POST /templates/{id}/versions/{version_id}/preview` | `preview_pdf_template_version` | `templates:read` | SVG only, 0 quota, 30/h/ws |
| 10 | `POST /validate` | `validate_render` | `render` or `templates:read` | 0 quota; requires enabled+active |
| 11 | `POST /render/batch-token` | `create_render_batch_token` | `render` | sets up `tmp:` images |
| 12 | `POST /render` | `render_pdf` | `render` | 1 quota; requires enabled+active |
| 13 | `POST /render/batch` | `render_pdf_batch` | `render` | 202 + ZIP; requires enabled+active |
| 14 | `GET /jobs/{job_id}` | `get_job` | `render` (email jobs need `email`) | poll batch |

Console-only PDF-template operations (console host `https://dash.pdfpost.app`, session cookie +
CSRF; not available via `/api/v1/*` or MCP): `PATCH/DELETE /api/templates/{id}`,
`POST /api/templates/{id}/enable|disable|duplicate`, `POST /api/templates/{id}/versions/{vid}/publish`
and `/create-draft`, `DELETE /api/templates/{id}/versions/{vid}`, `GET .../versions/{vid}/diff`,
`POST .../versions/{vid}/validate` (console dry run), `POST .../versions/{vid}/preview` (console
preview; supports PDF + inline `override`), and `/api/templates/assets/*`. The Open API exposes
neither these operations nor their `/api/v1/*` equivalents (`404`/`405`).

Useful response fields:

- Create template (`201`): `id`, `name`, `description`, `category`, `status: "unlaunched"`,
  `enabled: false`, `activeVersionId: null`, `activeVersionNumber: null`, `draftVersionId`,
  `sourceLibraryId`, `varCount`, `paginationMode`, `latestChangelog`, `createdAt`, `updatedAt`.
- Version content (`200`): `id`, `templateId`, `versionNumber` (null for draft), `status`,
  `sourceVersionId`, `sourceVersionNumber`, `kind`, `schemaVersion`, `pageFormat`, `paginationMode`,
  `layout`, `variables`, `computed`, `inputSchema`, `sampleData`, `referencedAssets`, `schemaHash`,
  `varCount`, `changelog`, `updatedAt`, `publishedAt`.
- Template detail (`200`): `templateId`, `name`, `description`, `category`, `status`, `enabled`,
  `activeVersionId`, `versionNumber`, `draftVersionId`, `sourceLibraryId`, `varCount`,
  `paginationMode`, `latestChangelog`, `createdBy`/`updatedBy` (API key writes show
  `{type:"api_key", id:"api_key:<keyId>", name:"api_key:<keyId>"}`), `schemaHash`, `schemaVersionId`,
  `variables[]`, `inputSchema`, `computedSummary: {row: {items: [...]}, root: [...]}`, `metrics30d`,
  `referencedByEmailTemplates[]`.
- Preview (`200`): `requestId`, `versionId`, `pages: [{page, svg, widthPt, heightPt}]`, `totalPages`,
  `truncated`, `warnings[]`, `renderMs`.

## 2. Discover and read

```bash
API=https://api.pdfpost.app/api/v1
AUTH="Authorization: Bearer ppk_..."

# List all templates, including unlaunched/draft ones (default status is "enabled")
curl -sS -H "$AUTH" "$API/templates?status=all&limit=50"

# Filter/search
curl -sS -H "$AUTH" "$API/templates?status=unlaunched&category=finance&q=invoice&limit=20"

# Template detail + current schema (active version if any, else draft)
curl -sS -H "$AUTH" "$API/templates/K7mN2pQ9xR4"

# Versions (draft first, then versionNumber desc; hard cap 25)
curl -sS -H "$AUTH" "$API/templates/K7mN2pQ9xR4/versions"

# Full draft content — fetch this before every update
curl -sS -H "$AUTH" "$API/templates/K7mN2pQ9xR4/versions/V9mN4pQ2xR7"
```

Query rules for `GET /templates`: `status` ∈ `all | enabled | disabled | unlaunched | has_draft`
(default `enabled`; invalid → `400 invalid_template_params`); `category` ∈ `trade | logistics |
finance | general | other` (or `all`); `q` matches name/description (case-insensitive, `%`/`_`/`\`
escaped); `cursor` opaque from `nextCursor`; `limit` clamped `1..=100` (default 50). The list reads
variables from the active version, falling back to the draft, without reading `layout`.

## 3. Create a template (draft) — or clone a library template

Direct authoring with a complete payload (`examples/minimal-invoice.json` is already in create shape):

```bash
curl -sS -X POST "$API/templates" \
  -H "$AUTH" -H "Content-Type: application/json" \
  -H "X-PDFPost-Source: agent" \
  -d @examples/minimal-invoice.json
```

Response `201` → save `id` and `draftVersionId`:

```json
{
  "id": "K7mN2pQ9xR4",
  "status": "unlaunched",
  "enabled": false,
  "activeVersionId": null,
  "draftVersionId": "V9mN4pQ2xR7",
  "varCount": 10,
  "paginationMode": "flow"
}
```

Blank A4 v2 draft (no `layout`, no `sourceLibraryId`; supplied `variables`/`sampleData` are ignored):

```bash
curl -sS -X POST "$API/templates" -H "$AUTH" -H "Content-Type: application/json" \
  -d '{"name":"Blank A4 Draft","category":"general"}'
```

Clone an official library template (mutually exclusive with `layout`; `locale` optional):

```bash
curl -sS -X POST "$API/templates" -H "$AUTH" -H "Content-Type: application/json" \
  -d '{"name":"My Commercial Invoice","category":"trade","sourceLibraryId":"L7mN2pQ9xR4","locale":"en-US","changelog":"Cloned from library"}'
```

Rules: `layout` + `sourceLibraryId` together → `400 invalid_template_params`; body fields
`changelog`, `schemaVersion`, `variables`, `computed`, `sampleData` are ignored in clone mode; in
blank mode `variables`/`sampleData` are ignored; `sourceLibraryId` unknown/unpublished → `404
not_found`; Free template quota exceeded → `403 template_quota_exceeded`.

## 4. Update the draft (full replacement)

1. Fetch the current version: `GET /templates/{id}/versions/{version_id}`.
2. Build the complete replacement body: `schemaVersion`, `layout`, `variables`, `computed` (if any),
   `sampleData`, `changelog`.
3. `PUT`:

```bash
curl -sS -X PUT "$API/templates/K7mN2pQ9xR4/versions/V9mN4pQ2xR7" \
  -H "$AUTH" -H "Content-Type: application/json" -H "X-PDFPost-Source: agent" \
  -d @my-draft-body.json
```

Where `my-draft-body.json` has the shape:

```json
{
  "schemaVersion": 2,
  "layout": { "unit": "mm", "page": { "width": 210, "height": 297 }, "fonts": { "default": ["Noto Sans CJK SC"] }, "pages": [ /* ... */ ] },
  "variables": { /* complete map */ },
  "computed": { "row": { /* ... */ }, "root": { /* ... */ } },
  "sampleData": { /* ... */ },
  "changelog": "Refined totals row"
}
```

- `layout` and `variables` are **required**; `computed` omitted/null **clears** computed; `sampleData`
  and `changelog` omitted are **preserved**; `schemaVersion` omitted defaults to `2`.
- Omitting a required body field (or sending the wrong JSON type) is an **Axum extractor rejection**:
  plain-text `422` (or `400` for invalid JSON, `415` for a bad `Content-Type`), not the JSON error envelope
  with an `error` code. Fix the request shape; do not look for `error` in the response.
- **Body size:** the API keeps Axum's default 2 MiB JSON body limit (not overridden), so the entire request
  body (`layout` + `variables` + `computed` + `sampleData` + envelope) must be under **2 MiB**; larger bodies
  are rejected at the HTTP layer (413, not the app error envelope). Keep it ≤ 1.9 MiB for headroom.
- Success `200`: `{ versionId, templateId, status: "draft", pageFormat, paginationMode, schemaHash,
  varCount, changelog, warnings: [], updatedAt }`.
- `409 template_version_not_draft` → not a draft (publish/enable is console-only); `409
  draft_already_exists` (on `POST .../versions`) → a draft already exists.
- Invalid template → `422 template_schema_invalid` with `errors[]`; see
  [validation-and-limits.md](validation-and-limits.md).

Start a new draft version for a template that has no draft (e.g. after a previous one was published;
normally a human uses the console's `create-draft`):

```bash
# Clone the current active version
curl -sS -X POST "$API/templates/K7mN2pQ9xR4/versions" \
  -H "$AUTH" -H "Content-Type: application/json" \
  -d '{"sourceVersionId":"V2xY5zA8bC3","changelog":"Next revision"}'

# Or create from a full direct payload
curl -sS -X POST "$API/templates/K7mN2pQ9xR4/versions" \
  -H "$AUTH" -H "Content-Type: application/json" \
  -d @my-draft-body.json
```

`201` returns `{ templateId, versionId, status: "draft", sourceVersionId, sourceVersionNumber,
pageFormat, paginationMode, schemaHash, varCount, changelog, warnings, createdAt }`. Omit `layout`
and omit `sourceVersionId` on a template with no active version → `400 invalid_template_params`.

## 5. Preview SVG

```bash
# Use the version's sampleData / generated sample
curl -sS -X POST "$API/templates/K7mN2pQ9xR4/versions/V9mN4pQ2xR7/preview" \
  -H "$AUTH" -H "Content-Type: application/json" \
  -d '{"format":"svg"}'

# Or preview with explicit data
curl -sS -X POST "$API/templates/K7mN2pQ9xR4/versions/V9mN4pQ2xR7/preview" \
  -H "$AUTH" -H "Content-Type: application/json" \
  -d '{"format":"svg","data":{"invoiceNo":"INV-2026-0042","items":[{"desc":"Sensor","qty":2,"unitPrice":120}]}}'
```

Response `200`:

```json
{
  "requestId": "01936a8b-7c4d-7e2f-8a1b-3c4d5e6f7a8b",
  "versionId": "V9mN4pQ2xR7",
  "pages": [{ "page": 1, "svg": "<svg ...>", "widthPt": 595.28, "heightPt": 841.89 }],
  "totalPages": 1,
  "truncated": false,
  "warnings": [],
  "renderMs": 38
}
```

- `format` non-`svg` or `override` supplied → `400 invalid_template_params`.
- `data` must be a single object (array/scalar → `400 invalid_template_params`).
- Rate limit: 30/hour/workspace → `429 preview_rate_limit_exceeded`.
- Uses the real engine. To inspect a rendered image, save `pages[0].svg` and open it in a browser or
  convert it to PNG. `pages.length` is capped at 30; `totalPages > 30` sets `truncated: true`.
- Preview data uses the Standard image policy, so `asset:`/`builtin:`/`data:` images are accepted
  for **preview data**; production render data is stricter.

## 6. Console hand-off (human)

The template is still `unlaunched`. Ask the user (or the console UI) to:

1. open `https://dash.pdfpost.app` → PDF templates → the template → publish the draft;
2. confirm the template is enabled (first publish auto-enables; disabled templates can be enabled
   again after publishing).

Console endpoints behind that UI (for reference only; not callable with `ppk_` API keys):
`POST /api/templates/{id}/versions/{versionId}/publish` (`{changelog?, enableTemplate?}`),
`POST /api/templates/{id}/enable`, `POST /api/templates/{id}/disable`,
`POST /api/templates/{id}/duplicate`, `PATCH/DELETE /api/templates/{id}`,
`POST /api/templates/{id}/versions/{versionId}/create-draft`, `GET .../diff`,
`POST .../validate`, `POST .../preview` (PDF/SVG + `override`).

Verify with:

```bash
curl -sS -H "$AUTH" "$API/templates/K7mN2pQ9xR4"
# expect status "enabled", enabled true, activeVersionId set, draftVersionId null
```

## 7. Validate data and render (after the template is enabled)

Validate (0 quota, no audit; requires enabled + active version):

```bash
curl -sS -X POST "$API/validate" -H "$AUTH" -H "Content-Type: application/json" \
  -d '{
    "templateId": "K7mN2pQ9xR4",
    "versionId": "V2xY5zA8bC3",
    "data": { "invoiceNo": "INV-2026-0042", "items": [{ "desc": "Sensor", "qty": 2, "unitPrice": 120 }] },
    "strict": false
  }'
```

Response `200`: `{ valid: true, requestId, templateId, versionId, recordCount, remoteImages,
tempAssets, unknownFields: [], billed: false }`. Invalid data → `422 schema_validation_failed` with
`fields[]`; unlaunched/disabled → `400 template_disabled`; draft `versionId` → `400
template_version_not_published`.

Render a single PDF (1 quota on success; `data` must be a single object; ≤ 50 pages):

```bash
# stream (default): 200 application/pdf bytes
curl -sS -X POST "$API/render" -H "$AUTH" -H "Content-Type: application/json" \
  -H "Idempotency-Key: inv-2026-0042-1" \
  -d '{
    "templateId": "K7mN2pQ9xR4",
    "data": { "invoiceNo": "INV-2026-0042", "items": [{ "desc": "Sensor", "qty": 2, "unitPrice": 120 }] },
    "filename": "INV-2026-0042"
  }' -o invoice.pdf -D headers.txt

# artifact: 200 application/json with short-lived R2 URL (artifact expires in 24h)
curl -sS -X POST "$API/render" -H "$AUTH" -H "Content-Type: application/json" \
  -d '{
    "templateId": "K7mN2pQ9xR4",
    "data": { "invoiceNo": "INV-2026-0042", "items": [{ "desc": "Sensor", "qty": 2, "unitPrice": 120 }] },
    "filename": "INV-2026-0042",
    "output": "artifact"
  }'
```

Response headers (stream): `Content-Disposition: attachment; filename="INV-2026-0042.pdf"`,
`X-Request-Id`, `X-Template-Version-Id`, `X-Render-Ms`, `X-Page-Count`, `X-Pdf-Bytes`,
`X-Billed-Pdf`, `X-RateLimit-*`, `Cache-Control: no-store, private`. Artifact response fields:
`requestId`, `templateId`, `templateVersionId`, `downloadFilename`, `artifactBytes`, `pageCount`,
`renderMs`, `billedPdf`, `idempotentReplay`, `downloadUrl`, `downloadUrlExpiresInSecs: 900`,
`artifactExpiresAt`, `artifactExpired`.

Batch render (non-empty JSON object array; 1..=plan.max_batch_size; 202 + ZIP; per record ≤ 100
pages):

```bash
curl -sS -X POST "$API/render/batch" -H "$AUTH" -H "Content-Type: application/json" \
  -d '{
    "templateId": "K7mN2pQ9xR4",
    "data": [
      { "invoiceNo": "INV-1", "items": [{ "desc": "A", "qty": 1, "unitPrice": 10 }] },
      { "invoiceNo": "INV-2", "items": [{ "desc": "B", "qty": 2, "unitPrice": 20 }] }
    ],
    "filename": "invoices.zip",
    "filenameRule": "INV-{{ invoiceNo | strip | upcase }}.pdf"
  }'
# -> 202 { jobId, statusUrl, total, ... }
curl -sS -H "$AUTH" "$API/jobs/J9kL4mN7pQ2"
```

Poll `GET /jobs/{jobId}` with backoff until `status` is `succeeded`, `partial_failed`, or `failed`;
`downloadUrl` is a fresh 15-minute presigned GET, valid while the ZIP artifact is within 24 h. See
[pdfpost-api](../../pdfpost-api/SKILL.md) for batch/delivery details.

## 8. Dynamic image flow (`tmp:` WebP + batch token)

```bash
# 1) Request upload slots (only image/webp, 1..=524288 bytes, ≤ 200 per batch)
curl -sS -X POST "$API/render/batch-token" -H "$AUTH" -H "Content-Type: application/json" \
  -d '{"files":[{"clientRef":"photo","contentType":"image/webp","contentLength":48210}]}'
```

Response:

```json
{
  "batchId": "B9xK2mP7qR1",
  "batchToken": "v1.<opaque>",
  "slots": [{
    "clientRef": "photo",
    "fileId": "I4nM8vC2wZ9",
    "kind": "webp",
    "key": "tmp:B9xK2mP7qR1/I4nM8vC2wZ9.webp",
    "uploadUrl": "https://...",
    "method": "PUT",
    "requiredHeaders": { "Content-Type": "image/webp", "Content-Length": "48210" }
  }],
  "putExpiresInSecs": 120,
  "tokenExpiresInSecs": 900,
  "maxImageBytes": 524288
}
```

```bash
# 2) PUT the exact bytes to uploadUrl with the exact requiredHeaders (within 120s)
curl -sS -X PUT "<uploadUrl>" -H "Content-Type: image/webp" -H "Content-Length: 48210" \
  --data-binary @photo.webp

# 3) Validate / render with the tmp: reference and batchToken
curl -sS -X POST "$API/validate" -H "$AUTH" -H "Content-Type: application/json" \
  -d '{"templateId":"K7mN2pQ9xR4","batchToken":"v1.<opaque>","data":{"photo":"tmp:B9xK2mP7qR1/I4nM8vC2wZ9.webp"}}'

curl -sS -X POST "$API/render" -H "$AUTH" -H "Content-Type: application/json" \
  -d '{"templateId":"K7mN2pQ9xR4","batchToken":"v1.<opaque>","data":{"photo":"tmp:B9xK2mP7qR1/I4nM8vC2wZ9.webp"}}' \
  -o out.pdf
```

Notes: `tmp:` refs must belong to the same batch token manifest; the token is bound to the workspace
and API channel; other image schemes in `data` on `/validate`/`/render` → `400
temp_asset_protocol_forbidden`. A template can avoid sending an image at all by declaring a
`builtin:`/`asset:` default on the image variable (see [assets-and-images.md](assets-and-images.md)).

## 9. Logs

```bash
curl -sS -H "$AUTH" "$API/templates/K7mN2pQ9xR4/logs?limit=20&status=failed&channel=pdf&source=agent"
```

Response: `{ templateId, retentionDays, limit, maxLimit: 100, items: [...] }`, clipped to plan
retention (Free 7 / Pro 30 / Business 90 days). Preview attempts and renders write audit logs;
`/api/v1/validate` writes none. Requires `logs:read`.

## 10. MCP equivalents

MCP exposes the same capabilities as tools (see [pdfpost-api](../../pdfpost-api/SKILL.md) for transport,
client config, and raw JSON-RPC). Tool names and arguments:

| Step | Tool | Arguments |
| --- | --- | --- |
| List | `list_pdf_templates` | `{ q?, category?, status?, cursor?, limit? }` |
| Read template | `get_pdf_template` | `{ templateId }` |
| Create template | `create_pdf_template` | `{ name, description?, category?, sourceLibraryId?, locale?, changelog?, schemaVersion?, layout?, variables?, computed?, sampleData? }` |
| List versions | `list_pdf_template_versions` | `{ templateId }` |
| Read version | `get_pdf_template_version` | `{ templateId, versionId }` |
| Create draft version | `create_pdf_template_version` | `{ templateId, sourceVersionId?, changelog?, schemaVersion?, layout?, variables?, computed?, sampleData? }` |
| Update draft | `update_pdf_template_draft` | `{ templateId, versionId, schemaVersion?, layout, variables, computed?, sampleData?, changelog? }` |
| Preview SVG | `preview_pdf_template_version` | `{ templateId, versionId, format?: "svg", data? }` |
| Validate data | `validate_render` | `{ templateId, versionId?, batchToken?, data, strict? }` |
| Batch token | `create_render_batch_token` | `{ existingBatchToken?, files: [{ clientRef, contentType: "image/webp", contentLength }] }` |
| Render | `render_pdf` | `{ templateId, versionId?, batchToken?, data, filename?, output?: "stream"\|"artifact", idempotencyKey? }` |
| Batch render | `render_pdf_batch` | `{ templateId, versionId?, batchToken?, data: [...], filename?, filenameRule?, idempotencyKey? }` |
| Poll job | `get_job` | `{ jobId }` |
| Logs | `get_pdf_template_logs` | `{ templateId, status?, channel?, source?, limit? }` |

Example raw MCP call (`tools/call`; `Accept: application/json, text/event-stream`):

```bash
curl -sS -X POST "https://mcp.pdfpost.app/api/mcp" \
  -H "Authorization: Bearer ppk_..." \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"create_pdf_template","arguments":{
        "name":"Agent Invoice","category":"finance",
        "layout":{"unit":"mm","page":{"width":210,"height":297},"pages":[{"layout":"flow","elements":[{"type":"text","content":"Invoice {{invoiceNo}}","size":18}]}]},
        "variables":{"invoiceNo":{"type":"string","required":true,"maxLength":40}},
        "sampleData":{"invoiceNo":"INV-1"}
      }}}'
```

The MCP server automatically adds `X-PDFPost-Source: mcp`; raw REST callers can send
`X-PDFPost-Source: agent|mcp|api`. MCP tool failures return `isError: true` with structured JSON
(`error`, `message`, `httpStatus`, `requestId?`, `requiredScope?`, `retryAfterSecs?`, `hint?`).

## 11. Retry and idempotency notes

- Draft writes (`POST /templates`, `POST .../versions`, `PUT .../versions/...`) are not billable but
  are not idempotent: a retried `POST` may create a duplicate template/version. On ambiguous failures,
  re-read (`list_pdf_template_versions` / `get_pdf_template_version`) before retrying.
- `POST /render` and `POST /render/batch` are billable; pass `Idempotency-Key` (≤ 128 chars, 24 h
  replay) and reuse the same key + identical payload. Same key + different payload → `409
  idempotency_key_payload_mismatch`. A replay charges 0 (`X-Billed-Pdf: 0`, `X-Idempotent-Replay:
  true`); for `output: "artifact"`, `output` is part of the request hash.
- `429`: honor `Retry-After` / `retryAfterSecs`. Preview is limited to 30/h/ws; workspace RPM
  Free 20 / Pro 45 / Business 90.
- `400`/`409`/`422` are deterministic payload/state errors — fix the request, do not retry blindly.
- HTTP `413` on a template save (plain Axum rejection, no `error` field) means the JSON body exceeded the
  un-overridden 2 MiB Axum limit; shrink the payload rather than retrying.
- `503 asset_storage_not_configured` / `artifact_write_failed`: no quota was charged; use `stream`
  output or retry later.

## 12. Sources

- `architecture/apis/open_api.md` §1, §5, §7, §8, §9
- `architecture/apis/pdf_template.md` §3, §4, §6, §7, §9
- `pdfpost-api/src/lib.rs` (routes); `pdfpost-api/src/pdf_templates/{data_plane.rs,versions.rs,render_batch_tokens.rs}`
- `pdfpost-api/src/error.rs` (codes/status); `pdfpost-api/src/templates.rs` (limits)
- `pdfpost-mcp/src/lib/mcp/tools/{pdf.ts,render.ts,shared.ts}`; `pdfpost-mcp/README.md`
- `examples/*.json` (validated against the real engine; see `examples/README.md`)
