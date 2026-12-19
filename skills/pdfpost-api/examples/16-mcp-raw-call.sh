#!/usr/bin/env bash
# Send one raw MCP JSON-RPC body to the hosted Streamable HTTP endpoint.
# Usage: ./16-mcp-raw-call.sh [json-rpc-file]
#   default file: mcp-initialize.json
#   other examples: mcp-tools-list.json, mcp-tools-call-validate.json,
#                   mcp-tools-call-render-stream.json, mcp-tools-call-render-artifact.json,
#                   mcp-tools-call-get-job.json, mcp-tools-call-deliver.json, ...
# The endpoint is stateless (no Mcp-Session-Id), so each POST is self-contained.
set -euo pipefail

: "${PDFPOST_API_KEY:?Set PDFPOST_API_KEY to a ppk_ API key (47 chars, ppk_...)}"
MCP_URL="${PDFPOST_MCP_URL:-https://mcp.pdfpost.app/api/mcp}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RPC_FILE="${1:-$SCRIPT_DIR/mcp-initialize.json}"

if [ ! -f "$RPC_FILE" ]; then
  echo "JSON-RPC file not found: $RPC_FILE" >&2
  exit 1
fi

# Accept must include both media types for Streamable HTTP; the server responds with JSON
# (enableJsonResponse: true), never an SSE stream.
status="$(curl -sS -X POST "$MCP_URL" \
  -H "Authorization: Bearer $PDFPOST_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  --data-binary @"$RPC_FILE" \
  -o mcp-response.json -w '%{http_code}')"

echo "HTTP $status"
cat mcp-response.json
echo
if [ "$status" != "200" ]; then
  echo "HTTP-layer error (before JSON-RPC): 401 = missing/malformed key; 403 = Origin blocked (forbidden_origin); 500 = configuration/internal error." >&2
  exit 1
fi
echo "Tool failures are inside result.isError (see mcp-tool-error-result.json); HTTP 200 does not imply the tool succeeded."
