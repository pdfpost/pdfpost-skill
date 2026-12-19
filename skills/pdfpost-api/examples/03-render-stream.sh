#!/usr/bin/env bash
# Render one PDF synchronously with output="stream" (default): 200 application/pdf bytes.
# Charges 1 PDF quota on success; replay with the same Idempotency-Key + payload charges 0.
set -euo pipefail

: "${PDFPOST_API_KEY:?Set PDFPOST_API_KEY to a ppk_ API key}"
API_BASE="${PDFPOST_API_BASE_URL:-https://api.pdfpost.app/api/v1}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
IDEM_KEY="${IDEMPOTENCY_KEY:-invoice-CI-2026-0812}"
OUT_FILE="${OUT_FILE:-CI-2026-0812.pdf}"

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT
HEADERS="$TMP_DIR/headers.txt"

status="$(curl -sS -X POST "$API_BASE/render" \
  -H "Authorization: Bearer $PDFPOST_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Accept: application/pdf" \
  -H "Idempotency-Key: $IDEM_KEY" \
  --data-binary @"$SCRIPT_DIR/render-request-stream.json" \
  -D "$HEADERS" -o "$OUT_FILE" -w '%{http_code}')"

echo "HTTP $status"
if [ "$status" != "200" ]; then
  echo "Request failed; response body:"
  cat "$OUT_FILE"
  echo
  exit 1
fi

# Show the interesting response headers (never the request Authorization header).
tr -d '\r' < "$HEADERS" | grep -iE '^(content-type|content-disposition|x-request-id|x-template-version-id|x-render-ms|x-page-count|x-pdf-bytes|x-billed-pdf|x-idempotent-replay|x-ratelimit-|cache-control)' || true
echo "Saved $OUT_FILE ($(wc -c < "$OUT_FILE" | tr -d ' ') bytes)"
