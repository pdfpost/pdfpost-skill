#!/usr/bin/env bash
# Render one PDF synchronously with output="artifact": returns JSON with a short-lived R2 downloadUrl
# (presigned GET, 15 minutes; the stored artifact expires after 24 hours; charges 1 PDF quota on a new render).
# The downloadUrl is a bearer-like capability: do not log or share it.
set -euo pipefail

: "${PDFPOST_API_KEY:?Set PDFPOST_API_KEY to a ppk_ API key}"
API_BASE="${PDFPOST_API_BASE_URL:-https://api.pdfpost.app/api/v1}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
IDEM_KEY="${IDEMPOTENCY_KEY:-render-CI-2026-0812-artifact}"
OUT_FILE="${OUT_FILE:-CI-2026-0812.pdf}"
RESP_FILE="${RESP_FILE:-render-artifact-response.json}"

status="$(curl -sS -X POST "$API_BASE/render" \
  -H "Authorization: Bearer $PDFPOST_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json" \
  -H "Idempotency-Key: $IDEM_KEY" \
  --data-binary @"$SCRIPT_DIR/render-request-artifact.json" \
  -o "$RESP_FILE" -w '%{http_code}')"

echo "HTTP $status"
if [ "$status" != "200" ]; then
  cat "$RESP_FILE"
  echo
  echo "Expected 200 with artifact JSON; 503 asset_storage_not_configured / artifact_write_failed means no quota was charged."
  exit 1
fi

cat "$RESP_FILE"
echo

# Extract downloadUrl (python3 optional; if unavailable, copy it from the JSON above).
URL=""
if command -v python3 >/dev/null 2>&1; then
  URL="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["downloadUrl"])' "$RESP_FILE" 2>/dev/null || true)"
fi

if [ -n "$URL" ]; then
  echo "Downloading artifact before the 15-minute URL expires..."
  curl -sS "$URL" -o "$OUT_FILE"
  echo "Saved $OUT_FILE ($(wc -c < "$OUT_FILE" | tr -d ' ') bytes)"
else
  echo "python3 not available (or downloadUrl missing); fetch downloadUrl from $RESP_FILE before it expires."
fi
