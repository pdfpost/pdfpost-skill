#!/usr/bin/env bash
# Queue a batch email delivery (Pro/Business + email scope).
# recipients is 1..max_batch_size (Pro 100 / Business 200); any invalid recipient or schema rejects the
# whole batch with 0 quota. Returns 202 + jobId + total + pollUrl; poll GET /jobs/{jobId}.
set -euo pipefail

: "${PDFPOST_API_KEY:?Set PDFPOST_API_KEY to a ppk_ API key}"
API_BASE="${PDFPOST_API_BASE_URL:-https://api.pdfpost.app/api/v1}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
IDEM_KEY="${IDEMPOTENCY_KEY:-deliver-batch-CI-2026-12-15}"

status="$(curl -sS -X POST "$API_BASE/deliver/batch" \
  -H "Authorization: Bearer $PDFPOST_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json" \
  -H "Idempotency-Key: $IDEM_KEY" \
  --data-binary @"$SCRIPT_DIR/deliver-batch-request.json" \
  -o deliver-batch-response.json -w '%{http_code}')"

echo "HTTP $status"
cat deliver-batch-response.json
echo
if [ "$status" != "202" ]; then
  exit 1
fi

if command -v python3 >/dev/null 2>&1; then
  JOB_ID="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("jobId",""))' deliver-batch-response.json 2>/dev/null || true)"
  if [ -n "$JOB_ID" ]; then
    echo "Job queued. Poll with: ./07-get-job.sh $JOB_ID"
  fi
fi
