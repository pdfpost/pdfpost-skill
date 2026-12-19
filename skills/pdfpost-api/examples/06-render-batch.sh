#!/usr/bin/env bash
# Submit an asynchronous batch render (non-empty array of objects -> one ZIP).
# Returns 202 + jobId + statusUrl; poll GET /jobs/{jobId} (see 07-get-job.sh) with backoff.
# Charges per successful item; the same Idempotency-Key + payload replays the original 202 for 24h.
set -euo pipefail

: "${PDFPOST_API_KEY:?Set PDFPOST_API_KEY to a ppk_ API key}"
API_BASE="${PDFPOST_API_BASE_URL:-https://api.pdfpost.app/api/v1}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
IDEM_KEY="${IDEMPOTENCY_KEY:-batch-CI-2026-12-15}"

status="$(curl -sS -X POST "$API_BASE/render/batch" \
  -H "Authorization: Bearer $PDFPOST_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json" \
  -H "Idempotency-Key: $IDEM_KEY" \
  --data-binary @"$SCRIPT_DIR/render-batch-request.json" \
  -o render-batch-response.json -w '%{http_code}')"

echo "HTTP $status"
cat render-batch-response.json
echo
if [ "$status" != "202" ]; then
  exit 1
fi

if command -v python3 >/dev/null 2>&1; then
  JOB_ID="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("jobId",""))' render-batch-response.json 2>/dev/null || true)"
  if [ -n "$JOB_ID" ]; then
    echo "Job queued. Poll with: ./07-get-job.sh $JOB_ID"
  fi
fi
