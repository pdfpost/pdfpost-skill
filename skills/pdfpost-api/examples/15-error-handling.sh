#!/usr/bin/env bash
# Error-handling / retry pattern for a billable POST /render call.
# - Reuses ONE Idempotency-Key + identical payload on every retry (safe to retry a billed call).
# - On 429: honors the Retry-After header (falls back to body.retryAfterSecs, then 5s).
# - On 409 idempotency_key_payload_mismatch: stops and explains (replay the original payload or use a new key).
# - On 409 idempotency_key_in_progress: waits ~2s and retries (the first request may still complete).
# - On 422 schema_validation_failed: prints fields[] (path / code / error); no quota was charged.
# - On 5xx: backs off and retries with the SAME key (failures release the key; the replay is free).
set -euo pipefail

: "${PDFPOST_API_KEY:?Set PDFPOST_API_KEY to a ppk_ API key}"
API_BASE="${PDFPOST_API_BASE_URL:-https://api.pdfpost.app/api/v1}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BODY_FILE="$SCRIPT_DIR/render-request-stream.json"
IDEM_KEY="${IDEMPOTENCY_KEY:-invoice-CI-2026-0812}"
OUT_FILE="${OUT_FILE:-CI-2026-0812.pdf}"
MAX_ATTEMPTS="${MAX_ATTEMPTS:-4}"

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

# Extract a top-level field from a JSON file without requiring jq (python3 optional).
json_field() {
  local file="$1" field="$2" fallback="${3:-}" value=""
  if command -v python3 >/dev/null 2>&1; then
    value="$(python3 -c '
import json, sys
try:
    with open(sys.argv[1], encoding="utf-8") as fh:
        data = json.load(fh)
    value = data.get(sys.argv[2])
    print("" if value is None else value)
except Exception:
    pass
' "$file" "$field" 2>/dev/null || true)"
  fi
  if [ -n "$value" ]; then printf '%s' "$value"; else printf '%s' "$fallback"; fi
}

attempt=1
while [ "$attempt" -le "$MAX_ATTEMPTS" ]; do
  HEADERS="$TMP_DIR/headers.txt"
  BODY="$TMP_DIR/body.bin"

  status="$(curl -sS -X POST "$API_BASE/render" \
    -H "Authorization: Bearer $PDFPOST_API_KEY" \
    -H "Content-Type: application/json" \
    -H "Accept: application/pdf" \
    -H "Idempotency-Key: $IDEM_KEY" \
    --data-binary @"$BODY_FILE" \
    -D "$HEADERS" -o "$BODY" -w '%{http_code}')"

  case "$status" in
    200)
      cp "$BODY" "$OUT_FILE"
      replay="$(tr -d '\r' < "$HEADERS" | awk 'tolower($1)=="x-idempotent-replay:" {print $2; exit}')"
      billed="$(tr -d '\r' < "$HEADERS" | awk 'tolower($1)=="x-billed-pdf:" {print $2; exit}')"
      echo "OK: HTTP 200, saved $OUT_FILE ($(wc -c < "$OUT_FILE" | tr -d ' ') bytes); billedPdf=${billed:-?} idempotentReplay=${replay:-false}"
      exit 0
      ;;
    429)
      retry_after="$(tr -d '\r' < "$HEADERS" | awk 'tolower($1)=="retry-after:" {print $2; exit}')"
      if [ -z "${retry_after:-}" ]; then
        retry_after="$(json_field "$BODY" retryAfterSecs 5)"
      fi
      [ -n "${retry_after:-}" ] || retry_after=5
      echo "HTTP 429 ($(json_field "$BODY" error rate_limit_exceeded)); waiting ${retry_after}s (Retry-After) before retry ${attempt}/${MAX_ATTEMPTS}."
      sleep "$retry_after"
      ;;
    409)
      err="$(json_field "$BODY" error unknown_conflict)"
      echo "HTTP 409 ($err):"
      cat "$BODY"; echo
      case "$err" in
        idempotency_key_payload_mismatch)
          echo "The key was reused with a different payload. Replay the exact original payload with this key, or use a NEW key for a new request." ;;
        idempotency_key_in_progress)
          echo "The original request is still in flight. Waiting 2s and retrying with the same key..."
          sleep 2
          continue ;;
        *)
          echo "Conflict: read message/extra fields above (e.g. draft_already_exists / template_version_not_draft)." ;;
      esac
      exit 1
      ;;
    422)
      echo "HTTP 422 $(json_field "$BODY" error schema_validation_failed): no quota was charged."
      cat "$BODY"; echo
      echo "Fix data using fields[].path / fields[].code / fields[].error (or template_schema_invalid errors[]), then run 02-validate.sh."
      exit 1
      ;;
    400|401|403|404)
      echo "HTTP $status ($(json_field "$BODY" error unknown_error)): not retryable as-is."
      cat "$BODY"; echo
      echo "See references/errors-and-retries.md for the code-specific fix."
      exit 1
      ;;
    5*)
      echo "HTTP $status ($(json_field "$BODY" error server_error)): no quota charged; backing off and retrying with the same Idempotency-Key."
      cat "$BODY"; echo
      sleep $(( attempt * 2 ))
      ;;
    *)
      echo "Unexpected HTTP $status:"
      cat "$BODY"; echo
      exit 1
      ;;
  esac

  attempt=$((attempt + 1))
done

echo "Gave up after $MAX_ATTEMPTS attempts. If the render may have succeeded, replay with the same Idempotency-Key and payload before trying a new key." >&2
exit 1
