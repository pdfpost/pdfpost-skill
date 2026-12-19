# MCP Connection Guide (Hosted Streamable HTTP)

> **When to read this:** when connecting DeepSeek Harness, Claude Code, Codex CLI, Cursor, VS Code, Cline, or Windsurf/Devin to PDFPost MCP; when calling the endpoint with raw JSON-RPC; when reading MCP tool results/errors; or when diagnosing 401/403/405/origin/timeout/artifact problems.

PDFPost MCP is a **hosted remote Streamable HTTP service**. There is no stdio mode, no local npm client, no OAuth, and no SSE. Every client connects to the same HTTPS endpoint and sends its PDFPost API key in a request header.

## Endpoint and transport

| Item | Value |
| --- | --- |
| Production endpoint | `POST https://mcp.pdfpost.app/api/mcp` (alias `POST https://mcp.pdfpost.app/mcp`) |
| Local/dev endpoint | `POST http://<host>:3001/api/mcp` (alias `/mcp`; `npm run dev` / `npm start` in `pdfpost-mcp` uses port 3001) |
| Transport | MCP Streamable HTTP, **stateless**, JSON responses (`enableJsonResponse: true`); no `Mcp-Session-Id` is issued or stored |
| JSON-RPC methods | `initialize`, `tools/list`, `tools/call` (and protocol notifications); method routing is handled by `@modelcontextprotocol/sdk` 1.32.3 |
| Authentication | `Authorization: Bearer ppk_...` (47 chars); fallback `X-PDFPost-API-Key: ppk_...` when `Authorization` is absent |
| OAuth / cookies | **None.** No authorization-server flow, no dynamic client registration, no browser session. Do not configure `oauth`/`auth` |
| SSE / sessions | **None.** `GET` and `DELETE` return `405`; no `Last-Event-ID` stream; no server-side session to terminate |
| Stdio / local package | **None.** No `command`/`args` client config; only remote HTTP entries |
| Server identity | `serverInfo: {name: "pdfpost-mcp", title: "PDFPost", version: "0.1.0", websiteUrl: "https://pdfpost.app"}`; `instructions` (draft-only boundary, workflows, limits) is returned by `initialize` |
| Tools | 26 tools, bare names on the wire (`get_workspace`, `render_pdf`, ...); usually displayed as `mcp__pdfpost__<tool>` |
| Health / descriptor | `GET /api/healthz` → `{status:"ok", service:"pdfpost-mcp", version:"0.1.0", transport:"streamable-http", endpoint:"/api/mcp"}`; `GET /` → service descriptor JSON |
| Upstream API | Server-side `PDFPOST_API_BASE_URL` (default `https://api.pdfpost.app/api/v1`); a bare origin is normalized to `/api/v1` |
| Runtime limits | Upstream timeout `PDFPOST_MCP_UPSTREAM_TIMEOUT_MS` default **60000 ms** (5000–600000); MCP request body `PDFPOST_MCP_MAX_BODY_BYTES` default **37748736** (36 MiB; 1024–64 MiB); route `maxDuration = 600`. **Effective tool-argument limit:** the upstream API keeps Axum's default ~2 MiB JSON body limit, so arguments whose JSON body exceeds ~2 MiB fail with `413` / tool error `http_413` even though the MCP transport allows 36 MiB. |
| Response headers | `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`; CORS headers only for allowlisted origins |

### HTTP behaviour by method

| Method / path | Result |
| --- | --- |
| `POST /api/mcp` (or `/mcp`) with valid key + JSON-RPC | `200` (JSON response; tool errors are inside the JSON-RPC result as `isError: true`) |
| `POST /api/mcp` without/with malformed key | `401` JSON `{error:"unauthorized", message}` + `WWW-Authenticate: Bearer realm="pdfpost-mcp"` |
| `POST /api/mcp` with a disallowed browser `Origin` | `403` JSON `{error:"forbidden_origin", message}` |
| `OPTIONS /api/mcp` | `204` with CORS headers when the origin is allowed (`Allow: POST, OPTIONS`); `403` for a disallowed origin |
| `GET /api/mcp` | `405` JSON `{error:"method_not_allowed", message:"...Use POST with Streamable HTTP JSON-RPC messages. SSE streams are not offered."}` + `Allow: POST, OPTIONS` |
| `DELETE /api/mcp` | `405` (stateless sessions cannot be terminated) |
| `/api/artifacts/*` | `404` — no MCP artifact route exists; artifact downloads go directly to PDFPost's R2 URL |
| `GET /api/healthz`, `GET /` | `200` unauthenticated; health does not call the upstream API |

## Auth headers and key handling

```http
POST /api/mcp HTTP/1.1
Host: mcp.pdfpost.app
Authorization: Bearer ppk_<43 base64url chars>
Content-Type: application/json
Accept: application/json, text/event-stream
```

- Key format: `ppk_` + 43 base64url chars = **47 characters** (same key as the Open API; create/revoke in the console at `https://dash.pdfpost.app`, **Settings → API Keys**). Never ask the user to paste a key into chat.
- Preferred: `Authorization: Bearer ppk_...`. Fallback: `X-PDFPost-API-Key: ppk_...` — used only when `Authorization` is **absent** (if `Authorization` is present and invalid, the request is rejected; no fallback).
- The MCP server validates the key shape (401 for missing/malformed/non-Bearer, with `WWW-Authenticate: Bearer realm="pdfpost-mcp"`), then forwards the key upstream as `Authorization: Bearer ...`. Unknown, revoked, expired, wrong-scope, plan-gated, and rate-limited errors come back from the Open API as **MCP tool errors** (`isError: true`), not as HTTP 401/403.
- The key is held in memory for the request only; not persisted, not logged, not echoed in errors. Upstream requests use `redirect: "error"` so the bearer token cannot be redirected to another host.
- **Trust boundary**: in hosted mode the API key traverses the PDFPost MCP service over TLS. If your policy forbids that, call the Open API (`https://api.pdfpost.app/api/v1`) directly with the same key.
- No OAuth fields, no cookies, no `X-PDFPost-API-Key` for browser sessions. If `Authorization` is omitted in a browser and `X-PDFPost-API-Key` is used, it is still a bearer-equivalent credential — keep it in memory, not in page URLs/logs.

## CORS

- **Default: deny any request that carries an `Origin` header** → `403 forbidden_origin`. CLI/harness clients do not send `Origin`, so they are unaffected.
- Enable browser-based clients by setting `PDFPOST_MCP_CORS_ORIGINS` on the MCP server to a comma-separated list of origins (e.g. `https://app.example.com,https://studio.example.com`) or `*`. Entries are normalized to origins; invalid entries fail server config. Note the sample `.env.example` sets `PDFPOST_MCP_CORS_ORIGINS=*` as an example; the code default (unset) is empty/deny — do not assume production is permissive.
- When allowed, responses echo `Access-Control-Allow-Origin: <origin>`, `Vary: Origin`, `Access-Control-Allow-Methods: POST, OPTIONS`, `Access-Control-Allow-Headers: Authorization, X-PDFPost-API-Key, Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID`, `Access-Control-Expose-Headers: Mcp-Session-Id, X-Request-Id, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset`, `Access-Control-Max-Age: 600`.
- CORS is about browser origins only; it is not authentication. API-key headers are still required. The MCP server uses no cookies, so `*` does not enable credentialed requests.

## Source attribution

- The MCP server adds `X-PDFPost-Source: mcp` and `User-Agent: PDFPost-MCP/0.1.0` to every upstream request. PDFPost records those calls as source **`agent`** (visible in template logs and `/api/v1/overview` source breakdowns).
- MCP clients do **not** need to (and should not) set source headers; they are not forwarded from client headers. For direct REST calls, optionally set `X-PDFPost-Source: agent` (or `mcp`) to get `agent` attribution; otherwise the call is `api`. See [auth-and-scopes.md](auth-and-scopes.md#source-attribution-source).

## Client configuration

All clients use the same URL and the same two headers. Use a credential/env reference wherever the client supports it; never commit a real `ppk_...` key. `ppk_...` below is a placeholder.

### DeepSeek Harness (DSH)

Uses `@deepseek-ai/dsh-mcp-client`. Merge the entry into the profile config `$DSH_HOME/profiles/<name>/cordis.patch.yml` (that profile only) or `$DSH_HOME/cordis.patch.yml` (all local profiles), or save it as an overlay and load it with `dsh web --patch <file>`. `DSH_HOME` defaults to `~/.dsh`.

```yaml
- insert:
    - id: mcp-pdfpost
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        serverName: pdfpost
        transport: streamable-http
        url: https://mcp.pdfpost.app/api/mcp
        headers:
          Authorization: 'Bearer ${credential:PDFPOST_API_KEY}'
        expandTemplates: true
        failOnStartupError: true
```

- `headers` are sent on every MCP request. `${credential:REF}` **requires** `expandTemplates: true`; without it the literal string is sent and upstream returns 401. `REF` must match `[A-Za-z_][A-Za-z0-9_]*`.
- Credential resolution order (default local credentials provider): credentials file (`~/.dsh/.credentials.yaml` `refs:`) → DSH start environment → project `.env` → `$DSH_HOME/.env`. Put `PDFPOST_API_KEY` in one of those (or `export PDFPOST_API_KEY=...` before launching DSH — the start environment is a snapshot, so exporting later has no effect).
- Do **not** add `oauth`; OAuth cannot be combined with an `Authorization` header (DSH rejects that combination).
- Optional: `startupTimeoutMs`, `toolLoading: on-demand`, `failOnStartupError: true` (fail fast on first connection error). The server name `pdfpost` produces tool names like `mcp__pdfpost__get_workspace`.

### Claude Code

```bash
claude mcp add --transport http pdfpost "https://mcp.pdfpost.app/api/mcp" \
  --header "Authorization: Bearer $PDFPOST_API_KEY"
```

- Default scope is local (current project, `~/.claude.json`); add `--scope project` to write the project root `.mcp.json` for sharing.
- Project `.mcp.json` remote entry must have `"type": "http"` (or `"streamable-http"`), and headers may use `${PDFPOST_API_KEY}` (supports `${VAR}` and `${VAR:-default}`):

```json
{
  "mcpServers": {
    "pdfpost": {
      "type": "http",
      "url": "https://mcp.pdfpost.app/api/mcp",
      "headers": { "Authorization": "Bearer ${PDFPOST_API_KEY}" }
    }
  }
}
```

- Do not configure `command`/`args`; there is no stdio command. Verify with `claude mcp list` and call `mcp__pdfpost__get_workspace` in a session.

### Codex CLI

Config file: `~/.codex/config.toml` (global) or a trusted project's `.codex/config.toml`.

```toml
[mcp_servers.pdfpost]
url = "https://mcp.pdfpost.app/api/mcp"
bearer_token_env_var = "PDFPOST_API_KEY"  # sends Authorization: Bearer <value>
# Alternatives (local private config only — never commit a key):
# http_headers = { "Authorization" = "Bearer ppk_..." }
# env_http_headers = { "Authorization" = "PDFPOST_AUTH_HEADER" }
enabled = true
required = true
startup_timeout_sec = 20
tool_timeout_sec = 60
```

- `bearer_token_env_var` reads the Codex process environment; export the variable **before** starting Codex, otherwise connection fails. `codex mcp list` shows configured servers.
- Do not configure OAuth fields. A large render may need a higher `tool_timeout_sec` (the server's upstream timeout is 60 s by default).
- If you must use `http_headers`, keep the file private (`chmod 600`) and out of version control; `env_http_headers` lets an env var supply the whole header value.

### Cursor

Config: project `.cursor/mcp.json` or global `~/.cursor/mcp.json` (a same-name project entry takes precedence).

```json
{
  "mcpServers": {
    "pdfpost": {
      "url": "https://mcp.pdfpost.app/api/mcp",
      "headers": { "Authorization": "Bearer ${env:PDFPOST_API_KEY}" }
    }
  }
}
```

- Cursor supports `${env:NAME}` in `url` and `headers`; if the variable is unset it expands to an empty string and upstream returns 401. Set it in the environment that launches Cursor (or use Cursor's own env settings).
- Remote entries need only `url` + `headers`; do not configure OAuth/`auth`/`command`/`args`.

### VS Code

Project `.vscode/mcp.json` (or profile `mcp.json`) uses top-level `servers` + `inputs`:

```json
{
  "inputs": [
    { "type": "promptString", "id": "pdfpost-api-key", "description": "PDFPost API Key (ppk_...)", "password": true }
  ],
  "servers": {
    "pdfpost": {
      "type": "http",
      "url": "https://mcp.pdfpost.app/api/mcp",
      "headers": { "Authorization": "Bearer ${input:pdfpost-api-key}" }
    }
  }
}
```

- `servers` is the VS Code editor-managed ("Local harness") format, officially deprecated (Local harness planned for removal 2027-02); existing configs still work.
- The newer Copilot-native config reads `.mcp.json` / `~/.copilot/mcp-config.json` in portable `mcpServers` form with `"type": "http"` and env interpolation (`${PDFPOST_API_KEY}`) in `headers`; `inputs` does not apply there. Example:

```json
{
  "mcpServers": {
    "pdfpost": {
      "type": "http",
      "url": "https://mcp.pdfpost.app/api/mcp",
      "headers": { "Authorization": "Bearer ${PDFPOST_API_KEY}" }
    }
  }
}
```

- No `"type": "stdio"` entry; the service is remote HTTP only.

### Cline

Config: IDE panel **MCP Servers → Configure MCP Servers**, or CLI `~/.cline/data/settings/cline_mcp_settings.json`; top-level `mcpServers`:

```json
{
  "mcpServers": {
    "pdfpost": {
      "type": "streamableHttp",
      "url": "https://mcp.pdfpost.app/api/mcp",
      "headers": { "Authorization": "Bearer ppk_..." },
      "disabled": false,
      "autoApprove": []
    }
  }
}
```

- The remote entry **must** include `"type": "streamableHttp"`; omitting it falls back to legacy SSE, which this server does not support (it will fail).
- Cline `headers` env interpolation is not documented; keep this settings file local and private (`chmod 600`), never commit or paste the key. Prefer `autoApprove: []` so tool calls are reviewed.

### Windsurf (now Devin Desktop)

Config: `~/.config/devin/mcp_config.json` or `.devin/mcp_config.json` (legacy path `~/.codeium/windsurf/mcp_config.json` is still compatible); top-level `mcpServers`:

```json
{
  "mcpServers": {
    "pdfpost": {
      "url": "https://mcp.pdfpost.app/api/mcp",
      "headers": { "Authorization": "Bearer ${env:PDFPOST_API_KEY}" }
    }
  }
}
```

- Always use `url` (not the legacy `serverUrl`): Cascade recognizes both, Devin Local only recognizes `url`.
- Cascade `headers` supports `${env:NAME}` and `${file:...}` (unset env expands to empty → 401). For Devin Local, put personal keys in a non-committed `.devin/mcp_config.local.json`.
- No OAuth fields; do not configure `command`/`args`.

## Raw JSON-RPC (curl)

Use these to verify connectivity or script the MCP protocol without a client library. Always send `Accept: application/json, text/event-stream` and `Content-Type: application/json`, plus the key header.

### Initialize

```bash
curl -sS -X POST "https://mcp.pdfpost.app/api/mcp" \
  -H "Authorization: Bearer $PDFPOST_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"curl","version":"1.0.0"}}}'
```

- Supported protocol versions: `2025-11-25` (SDK latest), `2025-06-18`, `2025-03-26`, `2024-11-05`, `2024-10-07`. The response returns the negotiated `protocolVersion`, `capabilities`, `serverInfo` (`pdfpost-mcp` / `PDFPost` / `0.1.0`), and `instructions`.
- No `Mcp-Session-Id` header is issued; the server is stateless. Each POST is handled by a fresh `McpServer` instance, so you do not need to persist a session for subsequent calls (a raw `tools/list` or `tools/call` works on its own; standard MCP clients still perform the initialize handshake).

### List tools

```bash
curl -sS -X POST "https://mcp.pdfpost.app/api/mcp" \
  -H "Authorization: Bearer $PDFPOST_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}'
```

Returns `result.tools` (26 entries) with `name`, `title`, `description`, `inputSchema`, and `annotations` (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`). No `outputSchema` is declared (outputs are returned as `structuredContent`).

### Call a tool

```bash
curl -sS -X POST "https://mcp.pdfpost.app/api/mcp" \
  -H "Authorization: Bearer $PDFPOST_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{
    "jsonrpc": "2.0",
    "id": 3,
    "method": "tools/call",
    "params": {
      "name": "get_workspace",
      "arguments": {}
    }
  }'
```

- `params.name` is the bare tool name (`get_workspace`, `render_pdf`, ...); `params.arguments` must satisfy the tool's strict JSON Schema (see [mcp-tools.md](mcp-tools.md)). Unknown properties and missing required fields are rejected before any upstream call.
- Use `id` for calls whose result you need; JSON-RPC notifications (no `id`, e.g. `notifications/initialized`) return no tool result. Client disconnects abort the in-flight upstream request (`request.signal`); per-call `extra.signal` also propagates MCP cancellation.

## Reading results

A JSON-RPC `result` for `tools/call` is an MCP `CallToolResult`:

| Field | Contents |
| --- | --- |
| `content` | Array of content blocks. JSON tools: one `{type:"text", text}` block (metadata prefix + pretty JSON). `render_pdf` stream: text + `{type:"resource", resource:{uri, mimeType:"application/pdf", blob:<base64>}}`. `render_pdf` artifact: text + `{type:"resource_link", uri, name, description, mimeType:"application/pdf", size?}`. |
| `structuredContent` | Object for JSON tools (the upstream JSON body). `render_pdf` stream: metadata object (`filename`, `templateId`, `templateVersionId`, `pageCount`, `renderMs`, `pdfBytes`, `billedPdf`, `idempotentReplay`, `delivery:"embedded_resource"`, `embeddedPdf:true`, `requestId?`, `rateLimit?`). `render_pdf` artifact: the upstream artifact JSON **unchanged** (`requestId`, `templateId`, `templateVersionId`, `downloadFilename`, `artifactBytes`, `pageCount`, `renderMs`, `billedPdf`, `idempotentReplay`, `downloadUrl`, `downloadUrlExpiresInSecs`, `artifactExpiresAt`, `artifactExpired`). |
| `isError` | Absent/false on success; `true` on expected tool failure. |
| `_meta` | `{pdfpost: {httpStatus, requestId?, rateLimit?, retryAfterSecs?}}` on success and API errors. |

Reading tips:

- Prefer `structuredContent` for machine fields; use `content` text only as a fallback or for humans. Tool outputs have no `outputSchema`, so do not assume strict output typing across versions.
- For `render_pdf` stream, decode `content.find(b => b.type === "resource").resource.blob` from base64. The resource URI is `urn:pdfpost:pdf:<requestId>` (or `urn:pdfpost:pdf:<templateId>:<filename>` when no request id); it is an identifier, not a fetchable URL. If your harness only shows embedded resources as diagnostics, call `render_pdf` with `output: "artifact"` or use `render_pdf_batch`.
- For `render_pdf` artifact, read `structuredContent.downloadUrl` (same as `resource_link.uri`) and fetch it directly from PDFPost's R2; the link expires in **900 s** and the object in 24 h. MCP does not proxy, store, or re-host it. Do not log or share the URL.
- The metadata prefix line in success `text` blocks looks like `requestId=... · rateLimit(remaining=44, limit=45, reset=30s)`; on errors the text begins `PDFPost API error (HTTP 403, insufficient_scope, requestId=...)`, followed by `hint:` and the structured JSON.
- Delivery tools return the upstream `202` body in `structuredContent` (`jobId` + `pollUrl`, plus `estimatedAttachments` for `deliver_email` or `total` for `deliver_email_batch`); `render_pdf_batch` returns `jobId` + `statusUrl` + `total`. Persist the `jobId` and poll with `get_job` in all cases.
- See [errors-and-retries.md](errors-and-retries.md) for the full `isError` contract, hints, and transport errors.

### Embedded PDF vs `resource_link` vs artifact

| | `output:"stream"` (default) | `output:"artifact"` | Batch render / delivery |
| --- | --- | --- | --- |
| MCP content | `text` + embedded `resource` (`application/pdf`, base64) | `text` + `resource_link` (R2 URL) | `text` only (JSON job body) |
| `structuredContent` | local metadata (includes `embeddedPdf:true`, `delivery:"embedded_resource"`) | upstream artifact JSON unchanged | upstream `202` or `get_job` JSON |
| URL | None | Upstream R2 presigned `downloadUrl` (15 min; object 24 h) | `get_job` → ZIP `downloadUrl` (fresh 15 min per poll; object 24 h) |
| Storage in MCP | None (bytes in memory only) | None (URL pass-through) | None (URL pass-through) |
| When | Harness consumes embedded resources or raw PDF bytes | Harness needs a URL / does not surface embedded resources | Multiple documents / email delivery |
| Failure | Upstream error → tool error | `503 asset_storage_not_configured` / `503 artifact_write_failed`; malformed/missing URL → `isError` `invalid_artifact_response` | R2 failure → `503 asset_storage_not_configured`; job failure in `get_job` |

## Server configuration (operator-side)

API keys are **never** configured on the server; they come from each MCP request. Operator env:

| Variable | Default | Notes |
| --- | --- | --- |
| `PDFPOST_API_BASE_URL` | `https://api.pdfpost.app/api/v1` | Upstream base; bare origin auto-appends `/api/v1`; must be http(s), no credentials/query/fragment. Local: `http://127.0.0.1:8080/api/v1`. |
| `PDFPOST_MCP_UPSTREAM_TIMEOUT_MS` | `60000` | One upstream request (connect + response body read); `5000`–`600000`. |
| `PDFPOST_MCP_CORS_ORIGINS` | empty (deny all `Origin`) | Comma-separated origins or `*`; invalid entries fail config. |
| `PDFPOST_MCP_MAX_BODY_BYTES` | `37748736` (36 MiB) | MCP request body max; `1024`–`64 MiB`. This is the MCP transport cap only; the upstream API currently enforces Axum's ~2 MiB default JSON body limit, so larger payloads fail with `http_413`. If you raise the MCP/proxy limits, raise the API body limit too. |

- `API Key` does not belong in `.env`, Docker images, or Git. The server has no artifact directory/TTL/public-URL config; `render_pdf` modes need no extra env.
- Stateless and horizontally scalable: no shared volume, no session affinity. `GET /api/healthz` does not call upstream, so it stays 200 even if the API is unreachable (tool calls then surface `upstream_*` errors).
- Health/root endpoints: `GET /api/healthz`, `GET /`. Both unauthenticated.

## Verify and troubleshoot

**Connectivity checks**

```bash
curl -sS https://mcp.pdfpost.app/api/healthz
# {"status":"ok","service":"pdfpost-mcp", ...}

# Raw initialize (proves network + key shape + MCP transport)
curl -sS -o /dev/null -w '%{http_code}\n' -X POST https://mcp.pdfpost.app/api/mcp \
  -H "Authorization: Bearer $PDFPOST_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"curl","version":"1.0.0"}}}'
# 200 = transport+key shape accepted; 401 = header format/key missing; 403 = Origin blocked
```

Client-side: `claude mcp list`, `codex mcp list`, or in the DSH/IDE session check that tools such as `mcp__pdfpost__get_workspace` / `mcp__pdfpost__render_pdf` are listed; call `get_workspace` to verify upstream auth, plan, and scopes.

| Symptom | Likely cause / fix |
| --- | --- |
| `401 unauthorized` (HTTP, + `WWW-Authenticate`) | Key missing, not `Bearer`, or not `ppk_` + 43 base64url (47 chars). Check for leading/trailing whitespace or a truncated copy. DSH: `expandTemplates: true` missing → literal `${credential:...}` sent. Cursor/Windsurf: env var unset → empty string. Codex: env var not exported before start. VS Code: `inputs` prompt cancelled/empty. |
| Tool error `401 invalid_api_key` / `api_key_revoked` / `api_key_expired` | Key shape passed MCP but upstream rejected it: wrong deployment, revoked, workspace deleted, or expired. Create/rotate the key in the console. |
| `403 insufficient_scope` (tool error) | Key lacks the endpoint's scope (e.g. `render` for `render_pdf`, `templates:read` for `get_pdf_template`, `email` for `deliver_email`). Add the reported scope in the console. `validate_render` accepts `render` **or** `templates:read`. |
| `403 plan_email_not_supported` (tool error) | Free workspace using email tools; upgrade to Pro/Business. |
| `403 forbidden_origin` (HTTP) | Browser `Origin` not allowlisted. Use a CLI/harness client that sends no `Origin`, or ask the operator to add the origin to `PDFPOST_MCP_CORS_ORIGINS` (or `*` for non-sensitive setups). |
| `405 method_not_allowed` | Client used `GET`/`DELETE` (SSE or session termination) — not supported. Check the client is configured for Streamable HTTP (Claude `--transport http`; Cline `"type":"streamableHttp"`; VS Code `"type":"http"`). |
| Connection refused / TLS error / `upstream_network` | Verify `https://mcp.pdfpost.app/api/mcp` is reachable from the client network (proxy/firewall), and that the MCP server can reach `PDFPOST_API_BASE_URL`. |
| `upstream_timeout` | Upstream exceeded `PDFPOST_MCP_UPSTREAM_TIMEOUT_MS` (default 60 s) or the client tool timeout fired. Retry; for large renders raise both the server env (≤600000 ms) and the client's tool timeout (e.g. Codex `tool_timeout_sec`, DSH startup/tool timeouts). |
| `upstream_aborted` | Client disconnected/cancelled; the call may still have reached PDFPost. Check `get_job`/logs before retrying billed submissions. |
| `upstream_invalid_response` | Upstream returned non-JSON/empty PDF/unexpected content type; check `PDFPOST_API_BASE_URL` points to the right API and retry. |
| `invalid_artifact_response` | `output:"artifact"` upstream response lacked a valid http(s) `downloadUrl`; retry or use `output:"stream"`. |
| `404` on `/api/artifacts/...` | Expected — MCP hosts no artifacts. Use the upstream R2 `downloadUrl` from the tool result / `get_job`. |
| Tool error `429` | Honor `retryAfterSecs` / `Retry-After`; workspace RPM (Free 20 / Pro 45 / Business 90 per min), preview 30/hour, batch-token 60/min. Back off; do not loop. |
| `409 draft_already_exists` / `template_version_not_draft` / `idempotency_key_payload_mismatch` | See [errors-and-retries.md](errors-and-retries.md). |
| `503 asset_storage_not_configured` / `artifact_write_failed` | Upstream R2 not configured or write failed; use `output:"stream"` for sync renders or retry with an idempotency key once storage is fixed. |
| Tool error `http_400` / `http_415` / `http_422` (plain upstream text) | Upstream Axum extractor rejected the request: malformed JSON (`400`), wrong/missing `Content-Type` (`415`), missing required field or wrong JSON type (`422`). MCP normally prevents these via strict schemas; fix the arguments (the error `message` is the raw upstream text, not a domain error code). |
| Tool error `http_413` / HTTP `413` ("body too large") | The effective upstream API body limit is ~2 MiB (Axum default), even though the MCP transport allows 36 MiB and docs mention a 32 MiB batch limit. Split the batch/recipients or reduce `data`; for MCP bodies >36 MiB or reverse-proxy limits, adjust `PDFPOST_MCP_MAX_BODY_BYTES` and the proxy together. |
| Tools not listed / server not connecting | Check the client's server name/path: DSH `transport: streamable-http` + `url`; Claude `--transport http`; Codex `[mcp_servers.pdfpost] url`; Cursor/Windsurf `url` (not `serverUrl`); Cline `"type":"streamableHttp"`; VS Code `servers` (or `mcpServers` for Copilot portable). Confirm the client supports remote Streamable HTTP (stdio-only clients cannot connect). |
| Client sends tools as `mcp__pdfpost__get_workspace` but not `get_workspace` | Expected display naming by harnesses; the wire name is always bare. DSH/Claude/Codex style `mcp__<serverName>__<tool>` when `serverName`/key is `pdfpost`. |

## What this server does not do

- No OAuth, no browser login, no cookie/session auth; keys only.
- No SSE, no sessions (no `Mcp-Session-Id`), no `GET`/`DELETE` transport.
- No stdio/local install/npm CLI.
- No template publishing/enabling/disabling/deleting/duplicating or metadata/routing mutations (draft-only; a human uses the console).
- No PDF storage, download proxy, or `/api/artifacts` route; artifacts and batch ZIPs are served by upstream R2 presigned URLs.
- No automatic upstream retries and no request/response replay storage.
- No API-key persistence or logging; keys are not server env config.

## Sources

- `pdfpost-mcp/README.md` — positioning, 26 tools, output delivery, auth/error model, config/deployment, known limits.
- `pdfpost-mcp/docs/clients.md` — client syntax for DSH, Claude Code, Codex CLI, Cursor, VS Code, Cline, Windsurf/Devin (checked 2026-12-19); credential references.
- `pdfpost-mcp/src/app/api/mcp/route.ts` — POST/GET/DELETE/OPTIONS behaviour, 401 + `WWW-Authenticate`, 405, CORS, stateless transport, `enableJsonResponse`, `maxRequestBodySize`, `maxDuration`.
- `pdfpost-mcp/src/lib/api-key.ts`, `src/lib/config.ts`, `src/lib/mcp/http-utils.ts`, `src/lib/mcp/api-client.ts`, `src/lib/mcp/result.ts`, `src/lib/mcp/tools/render-result.ts`, `src/lib/mcp/server.ts`, `src/lib/mcp/instructions.ts`, `src/lib/version.ts`.
- `pdfpost-mcp/src/app/api/healthz/route.ts`, `src/app/route.ts`, `next.config.ts` (`/mcp` rewrite), `.env.example`.
- `pdfpost-mcp/tests/*.test.ts`, `scripts/e2e-http.mjs` — raw HTTP cases (401/403/405/CORS/alias/fallback), stream/artifact behavior, abort handling.
- `pdfpost-landpage/src/lib/agent-skill.ts` — public baseline; `architecture/apis/open_api.md` §1.1 and `architecture/apis/api_key.md` §4.2 — source attribution.
