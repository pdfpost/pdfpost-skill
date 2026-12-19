#!/usr/bin/env bash
# Queue one high-priority email delivery (Pro/Business + email scope).
# Returns 202 + jobId + pollUrl + estimatedAttachments; poll GET /jobs/{jobId}.
# Quota is reserved at submission and charged on successful delivery. Retrying without the same
# Idempotency-Key + identical body can send duplicate email.
set -euo pipefail

: "${PDFPOST_API_KEY:?Set PDFPOST_API_KEY to a ppk_ API key}"
API_BASE="${PDFPOST_API_BASE_URL:-https://api.pdfpost.app/api/v1}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
IDEM_KEY="${IDEMPOTENCY_KEY:-deliver-CI-2026-0812}"

status="$(curl -sS -X POST "$API_BASE/deliver" \
  -H "Authorization: Bearer $PDFPOST_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json" \
  -H "Idempotency-Key: $IDEM_KEY" \
  --data-binary @"$SCRIPT_DIR/deliver-request.json" \
  -o deliver-response.json -w '%{http_code}')"

echo "HTTP $status"
cat deliver-response.json
echo
if [ "$status" != "202" ]; then
  exit 1
fi

if command -v python3 >/dev/null 2>&1; then
  JOB_ID="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("jobId",""))' deliver-response.json 2>/dev/null || true)"
  if [ -n "$JOB_ID" ]; then
    echo "Job queued. Poll with: ./07-get-job.sh $JOB_ID"
  fi
fi
