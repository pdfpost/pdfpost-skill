#!/usr/bin/env bash
# Create temporary WebP/SVG upload slots (image/webp or image/svg+xml, 1..5242880 bytes per file, up to 200 per batch).
# R2 must be configured; rate-limited to 60 token requests/min/workspace.
# Next: PUT each file to slots[].uploadUrl with the exact requiredHeaders and byte length = contentLength,
# then pass batchToken + tmp:{batchId}/{fileId}.{webp|svg} references in render data.
set -euo pipefail

: "${PDFPOST_API_KEY:?Set PDFPOST_API_KEY to a ppk_ API key}"
API_BASE="${PDFPOST_API_BASE_URL:-https://api.pdfpost.app/api/v1}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

status="$(curl -sS -X POST "$API_BASE/render/batch-token" \
  -H "Authorization: Bearer $PDFPOST_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json" \
  --data-binary @"$SCRIPT_DIR/batch-token-request.json" \
  -o batch-token-response.json -w '%{http_code}')"

echo "HTTP $status"
cat batch-token-response.json
echo
if [ "$status" != "200" ]; then
  exit 1
fi
echo "Upload each file to its uploadUrl (PUT, requiredHeaders, exact contentLength) within 120s, then use batchToken + tmp:{batchId}/{fileId}.{webp|svg} within 900s."
