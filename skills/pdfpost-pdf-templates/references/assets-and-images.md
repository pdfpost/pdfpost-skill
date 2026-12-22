# Image References, Assets, and the Upload Pipeline

**When to read this:** you need to decide which image reference scheme to use in a template or in
render `data`, are hitting `asset_not_found` / `asset_invalid_format` / `temp_asset_protocol_forbidden`
/ `path traversal rejected`, need the builtin asset catalog, want the console asset upload flow, or
need the exact size/pixel/SVG safety limits.

## 1. Reference schemes

Parsed after `trim()`:

| Scheme | Accepted format | Where the bytes come from |
| --- | --- | --- |
| `builtin:<slug>/<rel>` | `slug` = `[a-z0-9_-]+`; `rel` = cleaned relative path (no leading `/`, no `\`, no NUL, no `..`; `./` prefix and duplicate slashes are normalized) | Host-embedded read-only official library assets (§4) |
| `asset:<sha256>` | exactly 64 **lowercase** hex chars | Workspace private asset table (`pdf_template_assets`, R2 `assets/{ws}/{sha256}.{ext}`) |
| `data:image/<fmt>;base64,...` | prefix `data:image/`, metadata ending in `;base64` (case-insensitive), `fmt` any (PNG/JPEG/GIF/WebP/SVG bytes are sniffed after decode) | Inline bytes decoded in memory; validated with the same magic/pixel/SVG checks |
| `tmp:{batchId}/{fileId}.{webp\|svg}` | both segments `[A-Za-z0-9_-]{1,32}`, no `..`, `.webp` or `.svg` suffix | Temporary private R2 object (`tmp/render/{ws}/{batch}/{file}.{webp\|svg}`), fetched by the API/worker after token/manifest verification |
| `https://...` | URL parsed; HTTPS only; host must match the server allowlist | Remote fetch (off by default; see §6) |
| `http://...` | — | Always rejected |
| anything else | — | render `400 asset_invalid_format`; static scene `invalid_image_ref`; variable `default` `invalid_default`; runtime data field `invalid_image_ref` |

`data:image/...` validation only checks the prefix shape at Layer 2; actual base64 decode, magic
sniff, size, pixel, and SVG checks happen when the image is resolved at render time (preview or
official library/public render). All `data:` URLs are **completely forbidden** in tenant template
definitions (`layout`, `variables.*.default`, and `sampleData`) regardless of size.

## 2. Where each scheme is allowed

Three data-image policies exist in the engine:

- **Standard** — preview (console + Open API), console dry-run validate, official library/public
  sample renders, legacy tests.
- **TempOnly** — tenant data plane: `POST /api/v1/validate`, `POST /api/v1/render`,
  `POST /api/v1/render/batch`, CSV batch, and worker batch/email-attachment renders.
- **PublicInlineOnly** — anonymous `POST /api/public/render`.

| Reference | Static scene `src` + page background | Variable `default` | Runtime `data` (Standard: preview/console) | Runtime `data` (TempOnly: validate/render) | Runtime `data` (PublicInlineOnly) |
| --- | --- | --- | --- | --- | --- |
| `builtin:` | ✅ | ✅ | ✅ | ❌ `temp_asset_protocol_forbidden` | ✅ |
| `asset:` | ✅ (must exist & be owned) | ✅ | ✅ | ❌ `temp_asset_protocol_forbidden` | ❌ `public_workspace_asset_forbidden` |
| `data:image/...` | ❌ `inline_data_url_forbidden` | ❌ `inline_data_url_forbidden` | ✅ | ❌ `temp_asset_protocol_forbidden` | ✅ |
| `tmp:` | ❌ static scene save error `invalid_image_ref` | ❌ save error `invalid_default` (wrapped from the default image check) | ✅ (resolver lookup) | ✅ **only** dynamic scheme (needs `batchToken`) | ❌ `public_workspace_asset_forbidden` |
| `https://` | ⚠️ passes save, but data-plane render rejects it | ✅ if remote enabled else `remote_image_disabled` | ✅ if remote enabled | ❌ `temp_asset_protocol_forbidden` | ❌ `public_remote_image_forbidden` |

Key consequences:

- **Template-owned images** (static `src` and `default`s) can use `asset:`/`builtin:` freely; they are
  resolved even under TempOnly. A variable `default` may be `asset:`/`builtin:`/`https:` (inline
  `data:` and `tmp:` are forbidden at save time) — and `default` is applied when the caller omits/`null`s
  the field or sends `""` for an image, so a template can ship a default logo/seal that works on `/api/v1/render`.
- **Dynamic image values in `data` for production** (`/api/v1/render`, `/api/v1/validate`, batch,
  email attachments) can only be `tmp:{batchId}/{fileId}.{webp|svg}`. Sending `asset:`, `builtin:`,
  `data:`, or `https:` values for image fields ⇒ `400 temp_asset_protocol_forbidden` (the whole
  request is rejected, not just the field).
- **`https://` is unusable on the tenant data plane.** Even a static `https://` image in the scene
  passes save-time checks (it is not validated at save) but fails `/api/v1/render` with
  `400 temp_asset_protocol_forbidden` during media collection. Do not use it in templates.
- **Preview is more permissive**: Open API preview accepts `asset:` / `builtin:` / `data:` / `tmp:` /
  allow-listed `https:` in `data` (Standard policy), with workspace assets resolved from the asset
  table. This is useful for previewing a draft with a logo, but do not assume the same data will be
  accepted by `/render`.

### Validation timing summary

| Stage | What is checked |
| --- | --- |
| Save (Layer 1) | Static `src` and `background.image.src`: `asset:` format + hash recorded; `asset:` ownership verified after validation (`400 asset_not_found`); static `tmp:` rejected (`invalid_image_ref`); **any inline `data:` rejected (`inline_data_url_forbidden`)**; `https://` not checked; malformed `builtin:` **not** rejected (fails at render). Variable `default` image refs (including array defaults) are validated too: inline `data:` is reported as `inline_data_url_forbidden`, other bad refs as `invalid_default`, and `asset:` hashes are recorded for ownership checks. `sampleData` also rejects inline `data:` URLs (`inline_data_url_forbidden`) |
| Preview/render planning | Layer 2 policy check on image fields in `data`; template static/default refs recorded; media refs collected from the bound page tree |
| Asset fetch | `asset:` → resolver lookup by `(workspace, sha256)`; `builtin:` → embedded catalog; `tmp:` → token/manifest + R2 fetch; `https:` only if remote enabled; every fetched `data:`/`tmp:`/`asset:`/`builtin:` buffer validated (magic, size, pixels, SVG) |
| Failure codes | Static scene / defaults / `sampleData` `422 template_schema_invalid` codes `inline_data_url_forbidden`, `invalid_image_ref`, `invalid_default`; save `400 asset_not_found`; runtime data field errors `invalid_image_ref` / `remote_image_disabled`; protocol `400 temp_asset_protocol_forbidden`; render `400 asset_invalid_format` / `413 asset_too_large` / `400 asset_not_found` / `400 asset_remote_disabled` / `400 asset_ssrf_blocked` |

## 3. Workspace assets (`asset:<sha256>`)

### Upload and confirm (Open API/MCP + console)

Uploading and confirming persistent workspace assets (`asset:<sha256>`) is supported on **both** the
console and the Open API/MCP (`templates:write` scope, no plan gate, **30 req/min/workspace**).
`uploadToken`s are AEAD domain-separated per channel (`pdfpost_template_asset_upload_v1` for console
vs `pdfpost_template_asset_upload_api_v1` for `/api/v1/*`) and cannot be confirmed across channels.
Deleting (`DELETE /api/templates/assets/:sha256`) and binary preview-proxying (`GET /api/templates/assets/:sha256`)
remain **console-only** control-plane routes.

| Step | Endpoint | Notes |
| --- | --- | --- |
| 1. Request upload slot | Console: `POST /api/templates/assets/upload-token`<br>Open API: `POST /api/v1/templates/assets/upload-token` (MCP `create_pdf_template_asset_upload_token`, `templates:write`) | Body `{ "contentType": "image/webp", "contentLength": 42180 }`; **30 req/min/ws** (API also counts toward workspace RPM). Allowed MIME: static `image/webp` or sanitized `image/svg+xml`, **unified ≤ 5 MiB (5,242,880 B)**; `contentLength` must be `1..=5242880`; empty rejected (web console converts PNG/JPEG/GIF to static WebP locally). Returns `uploadUrl` (presigned PUT), `method: "PUT"`, `requiredHeaders` (`Content-Type`, `Content-Length`), `uploadToken` (AES-GCM, TTL **120 s**, bound to channel AAD + actor + workspace + staging key + declared MIME/bytes), `stagingKey` (`tmp/assets/{ws}/{uid}.{webp\|svg}`), `maxBytes`, `expiresInSecs: 120`, `expiresAt` |
| 2. Upload bytes | `PUT <uploadUrl>` | Send exactly the declared `Content-Type` and `Content-Length`; 120 s window |
| 3. Confirm | Console: `POST /api/templates/assets/confirm`<br>Open API: `POST /api/v1/templates/assets/confirm` (MCP `confirm_pdf_template_asset_upload`, `templates:write`) | Body `{ "uploadToken": "..." }`. Validates token AAD/ownership/expiry, staging key prefix, exact byte length, magic sniff + full image validation (size, pixels incl. WebP, SVG sanitization), detected MIME == declared MIME, then `CopyObject` to `assets/{ws}/{sha256}.{ext}`, deletes staging object, upserts `pdf_template_assets` (`created_by = api_key:<keyId>` on API; dedupe on `(workspace_id, sha256)`; a soft-deleted hash is revived). Returns `{ assetRef: "asset:<sha256>", sha256, mimeType, byteSize, width, height, deduplicated }` (console also returns `previewUrl: "/api/templates/assets/<sha256>"`, omitted on `/api/v1`) |
| Preview (console-only) | `GET /api/templates/assets/:sha256` | Workspace-scoped, `deleted_at IS NULL`; bytes with detected `Content-Type`, `X-Content-Type-Options: nosniff`, `Cache-Control: private, max-age=86400, immutable`; SVG also gets `Content-Security-Policy: default-src 'none'; sandbox`; missing/cross-tenant → `404` |
| Delete (console-only) | `DELETE /api/templates/assets/:sha256` | Owner/Admin; **30 req/min/ws**. Refuses with `409 asset_in_use` + `referencedBy[]` if any non-deleted workspace template schema references the hash; otherwise sets `deleted_at` (30-day grace, R2 object GC later). References are stored in `pdf_template_schemas.referenced_assets` |
| Error codes | `400 asset_invalid_format`, `400 asset_upload_token_invalid`, `400 asset_upload_not_found`, `400 asset_not_found`, `413 asset_too_large`, `409 asset_in_use`, `429 rate_limit_exceeded`, `503 asset_storage_not_configured` | |

Additional behavior:

- The asset is workspace-wide and shared across templates; `referenced_assets` is extracted only from
  `asset:<sha256>` in static scene `src` and variable `default` values (not from runtime `data`).
- Delete is soft: the object stays addressable through the preview endpoint only if not deleted; a
  template save referencing a soft-deleted hash fails with `400 asset_not_found`.
- `PDF_ASSET_MAX_BYTES` env can lower the engine/fetch max below 5 MiB; R2-backed fetch caps at
  `MAX_IMAGE_BYTES` (5 MiB). The API worker caches workspace asset bytes in a 64 MiB `moka` cache.

## 4. Builtin catalog (`builtin:<slug>/<rel>`)

Only these paths resolve; any other
`builtin:` path is **not validated at save time** and fails at render with `400
asset_invalid_format` (malformed ref) or `400 asset_not_found` (unknown slug/rel):

| `builtin:` reference | Content |
| --- | --- |
| `builtin:common/logo.svg` | PDFPost mark (249 B SVG) |
| `builtin:quotation/assets/logo.svg` | same as `common/logo.svg` |
| `builtin:commercial-invoice/assets/logo.svg` | same as `common/logo.svg` |
| `builtin:proforma-invoice/assets/logo.svg` | same as `common/logo.svg` |
| `builtin:certificate/assets/border.svg` or `builtin:certificate/border.svg` | certificate border frame |
| `builtin:certificate/assets/seal.svg` or `builtin:certificate/seal.svg` | official seal |
| `builtin:card/assets/logo.svg` or `builtin:card/logo.svg` | card logo |
| `builtin:ticket/assets/barcode.svg` or `builtin:ticket/barcode.svg` | ticket barcode |

Builtin assets are read-only and available to workspace templates on all plans (the resolver resolves
them for any workspace render, not just official library renders). They are not listed in
`referenced_assets` and need no ownership check.

## 5. Runtime inline images: SVG, raster, and safety limits

`inspect_and_validate_image` (called for uploaded assets, fetched temporary WebP, decoded `data:`
URLs, and remote images) enforces:

| Check | Limit / rule | Error |
| --- | --- | --- |
| Non-empty | `bytes.len() >= 1` | `asset_invalid_format` |
| Size | **Unified ≤ 5,242,880 B (5 MiB)** for both `image/webp` and `image/svg+xml` (historical PNG/JPEG/GIF rows remain readable) | `413 asset_too_large` |
| Format sniff | Magic bytes only: PNG `89 50 4E 47 0D 0A 1A 0A`; JPEG `FF D8 FF`; GIF `GIF87a`/`GIF89a`; WebP `RIFF....WEBP`; SVG = valid UTF-8 whose first 2048 bytes contain `<svg` (case-insensitive). Client MIME/extension is not trusted | `asset_invalid_format` |
| Dimensions | Raster `width > 0`, `height > 0`, `width × height <= 40,000,000` (40 MP), parsed from PNG IHDR, JPEG SOF, GIF logical screen, WebP `VP8 `/`VP8L`/`VP8X`. Malformed/truncated headers rejected | `asset_invalid_format` |
| SVG XML | Valid UTF-8; `xmlparser` tokenizer must not contain DTD/`<!DOCTYPE`/`<!ENTITY`; must parse with `roxmltree`; root element must be `<svg>` | `asset_invalid_format` |
| SVG elements | No `<script>`, no `<foreignObject>` (case-insensitive tag names) | `asset_invalid_format` |
| SVG attributes | No `on*` event handler attributes (`on` + ASCII letters), no `javascript:` / `vbscript:` schemes (after stripping ASCII whitespace/control chars and lowercasing, so entity/whitespace obfuscation is caught), `href`/`xlink:href`/`src` must not start with `http://`, `https://`, or `//`; no external `url(...)` in any attribute or CSS; `<style>` must not contain `@import` or forbidden schemes | `asset_invalid_format` |

Notes:

- SVG `<text>` content like `only=1 onward=true` is allowed (DOM-based checks, not naive regex).
- `data:` URL decode (`decode_data_url`): requires prefix `data:image/` and metadata ending in
  `;base64`; pre-checks payload length against `max_bytes/3*4 + 16` before base64 decode; decoded
  bytes then go through the checks above. Empty/malformed base64 ⇒ `asset_invalid_format`.
- **Temporary WebP/SVG (`tmp:`) strict validation** (batch-token flow): `image/webp` or `image/svg+xml`; bytes
  `1..=5,242,880` (5 MiB). For WebP: RIFF container size (`LE u32 at 4..8` + 8) must equal the actual byte length;
  non-animated (`VP8X` animation flag bit `0x02` must be clear); `width > 0`, `height > 0`, pixels
  ≤ 40,000,000. For SVG: full XML-parsed safety checks (see the SVG rules above). Content-Type and length must match the token manifest.
- **No server-side resizing or compression.** Images are embedded as provided; choose dimensions and
  formats yourself. For photos use WebP/JPEG; for logos/seals prefer SVG or small PNG. Vector PDFs
  stay vector for text/shapes; only raster images are embedded as bitmaps.
- `fit` (`cover` default, `contain`, `stretch`) controls how the image fills its box; it does not
  crop or modify the stored asset. `radius` clips corners.
- Preview SVG output of a rendered page is trusted Typst output; library/public preview endpoints
  additionally validate the rendered SVG with the SVG safety rules before serving/caching.

## 6. Remote `https://` images (default off)

- Enabled only when the server's `PDF_ASSET_ALLOWED_HOSTS` env is non-empty (comma-separated exact
  hosts or `*.suffix` wildcards; matching is on the lowercased host; `*.example.com` does not match
  `example.com`). `PDF_ASSET_MAX_BYTES` can lower the fetch cap.
- When enabled, a fetch: must be `https://`; literal IP hosts must be globally routable; DNS is
  resolved once and **every** resolved IP must be global (`is_global_ip`) and is pinned into the
  dialer (no re-resolution, no proxy); redirects are disabled (a 3xx response is blocked); connect and
  total timeout 3 s; streamed body capped at 5 MiB; fetched bytes go through
  `inspect_and_validate_image`. Results cache 32 MiB / 10 min.
- Limits: ≤ **20** unique remote URLs per request (`400 remote_image_limit_exceeded`); failures ⇒
  `400 asset_remote_disabled` (when no hosts configured), `400 asset_ssrf_blocked` (scheme/host/IP/
  redirect/DNS policy), `413 asset_too_large`, `400 asset_invalid_format`, or `500 render_failed` for
  network errors.
- **Not reachable from the tenant data plane**: validate/render/batch use TempOnly and reject remote
  URLs in data (`temp_asset_protocol_forbidden`), and static/`default` `https:` refs in a scene are
  collected as remote URLs and rejected by the same TempOnly guard at render. Only console preview /
  console validate (Standard policy) can exercise remote fetching. Treat `https://` as unsupported
  for API-authored templates.
- Public anonymous render rejects `https:` with `400 public_remote_image_forbidden`.

## 7. Dynamic images via `tmp:` + batch token (Open API / MCP)

For per-render dynamic images (customer photo, signature, QR):

1. `POST /api/v1/render/batch-token` (scope `render`; MCP `create_render_batch_token`):

   ```json
   {
     "existingBatchToken": null,
     "files": [
       { "clientRef": "photo", "contentType": "image/webp", "contentLength": 48210 }
     ]
   }
   ```

   - `files`: 1..=200 entries on the API channel; `clientRef` 1..=120 chars; `contentType` must be
     `image/webp` or `image/svg+xml` (the API channel rejects `text/csv`, PNG/JPEG/GIF, and any other type); `contentLength`
     `1..=5,242,880` (5 MiB).
   - Response: `{ batchId, batchToken, slots: [{ clientRef, fileId, kind: "webp" | "svg", key:
     "tmp:{batchId}/{fileId}.{webp|svg}", uploadUrl, method: "PUT", requiredHeaders }], putExpiresInSecs:
     120, tokenExpiresInSecs: 900, maxImageBytes: 5242880 }`. Rate limit: 60 token requests/min/ws.
   - `existingBatchToken` appends more slots to an existing batch (same limits, ≤ 200 images per batch).
   - Response `key` is the image reference to put in `data`; `batchToken` goes on the render/validate
     request.
2. Upload each file with `PUT <uploadUrl>` using exactly `requiredHeaders` (Content-Type
   `image/webp` or `image/svg+xml`, exact Content-Length) within 120 s. No API auth header is needed on the presigned URL.
3. Reference `tmp:{batchId}/{fileId}.{webp|svg}` in image variables of `data`, and pass
   `"batchToken": "<token>"` on the request:
   - `POST /api/v1/validate` validates refs against the token manifest when `batchToken` is supplied
     (and rejects refs not in the manifest);
   - `POST /api/v1/render` / `POST /api/v1/render/batch` verify and fetch the objects, check
     Content-Type/length/RIFF/animation/pixels, and pass them to the engine; objects are deleted
     after the job completes (R2 `tmp/` also has a 1-day lifecycle fallback);
   - Template preview (`POST /api/v1/templates/{id}/versions/{version_id}/preview`) does not take a
     `batchToken`; `tmp:` data values are looked up through the resolver and fail unless that exact
     object is present for the workspace/batch/file.
4. Limits & errors: token expires after **900 s**, PUT URLs after **120 s**; max 200 WebP per batch;
   `temp_asset_protocol_forbidden` (non-`tmp:` dynamic image value, or remote refs on data plane),
   `render_batch_token_invalid` (malformed/expired/wrong-channel/cross-workspace token),
   `temp_asset_not_found`, `temp_asset_invalid_webp` (not static WebP / bad RIFF / animated / bad
   dimensions), `temp_asset_too_large` (413), `temp_asset_etag_mismatch` (`412` when an object changed after
   verification).
   The console CSV pipeline has its own console-only batch-token route (console AAD, also allows one
   CSV ≤ 32 MiB); it is not available to API keys.

Template design for dynamic images:

- Declare the variable as `"type": "image"`, optionally with a `builtin:`/`asset:` `default`. At render
  time pass `tmp:...` for that field; omit it to use the default (e.g. a builtin seal or logo).
- Guard optional images with `"visible": "{{photo}}"` on a wrapper shape if you need to hide a frame;
  the image itself is pruned when its `src` is empty/null.
- Avoid image fields in `sampleData` for templates you render through `/api/v1/render`: pass
  `sampleData` values as `builtin:`/`asset:` only for **preview** (Standard policy), and remember
  `/api/v1/validate` (TempOnly) will reject them if supplied in `data` — omit the field so the
  template `default` applies, or use `tmp:` with a batch token.

## 8. Error and symptom table

| Symptom / code | Cause | Fix |
| --- | --- | --- |
| Save `422 template_schema_invalid` code `invalid_image_ref` | Static scene `src`/background `asset:` not 64 lowercase hex, or static `tmp:` (malformed `builtin:` is **not** caught here; it passes static and fails at render) | Use `asset:<64-hex>` or `builtin:<slug>/<rel>` |
| Save `422 template_schema_invalid` code `invalid_default` (path `variables.<key>.default`) | An image variable `default` uses a bad ref, `tmp:`, or unsupported scheme | Use `builtin:...` or an existing `asset:<sha256>` as the default |
| Save `400 asset_not_found` | `asset:<sha256>` not in this workspace (or soft-deleted) | Upload via Open API/MCP (`templates:write`) or the console first, or use a `builtin:` asset |
| Save `422` code `inline_data_url_forbidden` | Any inline `data:` URL in template `layout` (`src`/background), variable `default` (incl. array defaults), or `sampleData` | Upload as workspace asset (Open API/MCP or console) to get `asset:<sha256>`, or use `builtin:` |
| `422 schema_validation_failed` field `invalid_image_ref` | A runtime `data` value for an image variable is malformed or matches no allowed scheme | Send a valid scheme for the active policy (runtime render data → `tmp:...{webp\|svg}`; preview → `builtin:`/`asset:`/`data:`/`tmp:`); fix bad defaults at save time (`invalid_default`) |
| `400 temp_asset_protocol_forbidden` | Runtime image value is `asset:`/`builtin:`/`data:`/`https:` under TempOnly, or a `https:` image is present in the bound scene during data-plane render | Use `tmp:...{webp\|svg}` + `batchToken` for dynamic values; use `builtin:`/`asset:` only in static/default positions |
| `400 asset_invalid_format` at render | Malformed `builtin:` path; bad magic; truncated header; SVG unsafe; data URL not base64 | Fix the path/bytes; validate the image locally |
| `400 asset_not_found` at render | Unknown `builtin:` slug/rel; missing workspace asset at preview; missing temp object | Use a catalog path; ensure the asset exists and is not deleted |
| `400 asset_remote_disabled` / `asset_ssrf_blocked` / `remote_image_limit_exceeded` | Remote fetch disabled, policy violation, or > 20 unique URLs | Use builtin/asset/tmp; do not rely on remote images |
| `413 asset_too_large` | > 5 MiB for WebP/SVG (persistent or temp) | Downscale/re-encode to static WebP or trim SVG ≤ 5 MiB |
| `400 render_batch_token_invalid` / `temp_asset_not_found` / `temp_asset_invalid_webp` | Token expired/wrong channel/workspace; object missing; not a static WebP / wrong RIFF length / animated / > 40 MP | Request a fresh token; upload exact bytes with exact headers within 120 s; re-encode as static WebP or sanitized SVG |
| `400 asset_in_use` on delete | Some non-deleted template still references the hash | Update/remove referencing templates first |

