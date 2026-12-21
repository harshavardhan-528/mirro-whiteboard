#!/usr/bin/env bash
set -euo pipefail

BASE_URL="${1:-http://127.0.0.1:4000}"
echo "=== Verifying Mirro API at $BASE_URL ==="

echo "1. Health check..."
curl -sf "$BASE_URL/health" | grep -q '"status":"ok"' && echo "   PASS: /health"

echo "2. Creating eval session..."
SESSION=$(curl -sf -X POST "$BASE_URL/api/eval/session")
BOARD_ID=$(echo "$SESSION" | node -e "const d = JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.board_id);")
OWNER=$(echo "$SESSION" | node -e "const d = JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.owner_token);")
COMMENTER=$(echo "$SESSION" | node -e "const d = JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.commenter_token);")
VIEWER=$(echo "$SESSION" | node -e "const d = JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.viewer_token);")
echo "   PASS: board_id=$BOARD_ID"

echo "3. Creating sticky as owner..."
OBJ_ID=$(curl -sf -X POST "$BASE_URL/api/boards/$BOARD_ID/objects" \
  -H "Authorization: Bearer $OWNER" \
  -H "Content-Type: application/json" \
  -d '{"type":"sticky","x":100,"y":120,"text":"API test note"}' \
  | node -e "const d = JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.id);")
echo "   PASS: created object=$OBJ_ID"

echo "4. Verifying RBAC blocks viewer & commenter object writes (expect 403)..."
VIEWER_CODE=$(curl -s -o /dev/null -w "%{http_code}" -X POST "$BASE_URL/api/boards/$BOARD_ID/objects" \
  -H "Authorization: Bearer $VIEWER" \
  -H "Content-Type: application/json" \
  -d '{"type":"sticky","x":0,"y":0,"text":"Blocked"}')
test "$VIEWER_CODE" -eq 403 && echo "   PASS: viewer rejected with 403"

COMMENTER_CODE=$(curl -s -o /dev/null -w "%{http_code}" -X POST "$BASE_URL/api/boards/$BOARD_ID/objects" \
  -H "Authorization: Bearer $COMMENTER" \
  -H "Content-Type: application/json" \
  -d '{"type":"sticky","x":0,"y":0,"text":"Blocked"}')
test "$COMMENTER_CODE" -eq 403 && echo "   PASS: commenter rejected with 403"

echo "5. Verifying comment RBAC (commenter allowed 201, viewer blocked 403)..."
COMMENTER_COMMENT_CODE=$(curl -s -o /dev/null -w "%{http_code}" -X POST "$BASE_URL/api/boards/$BOARD_ID/comments" \
  -H "Authorization: Bearer $COMMENTER" \
  -H "Content-Type: application/json" \
  -d '{"x":140,"y":140,"text":"Looks good @owner"}')
test "$COMMENTER_COMMENT_CODE" -eq 201 && echo "   PASS: commenter created comment (201)"

VIEWER_COMMENT_CODE=$(curl -s -o /dev/null -w "%{http_code}" -X POST "$BASE_URL/api/boards/$BOARD_ID/comments" \
  -H "Authorization: Bearer $VIEWER" \
  -H "Content-Type: application/json" \
  -d '{"x":140,"y":140,"text":"Blocked"}')
test "$VIEWER_COMMENT_CODE" -eq 403 && echo "   PASS: viewer blocked from commenting (403)"

echo "6. Patching object as owner..."
curl -sf -X PATCH "$BASE_URL/api/boards/$BOARD_ID/objects/$OBJ_ID" \
  -H "Authorization: Bearer $OWNER" \
  -H "Content-Type: application/json" \
  -d '{"text":"Updated API test note"}' | grep -q "$OBJ_ID" && echo "   PASS: patched object"

echo "7. Starting async AI diagram job & polling..."
JOB_ID=$(curl -sf -X POST "$BASE_URL/api/boards/$BOARD_ID/ai" \
  -H "Authorization: Bearer $OWNER" \
  -H "Content-Type: application/json" \
  -d '{"task":"diagram","prompt":"Client -> API -> DB"}' \
  | node -e "const d = JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.jobId);")

AI_STATUS="queued"
for _ in $(seq 1 30); do
  AI_STATUS=$(curl -sf "$BASE_URL/api/boards/$BOARD_ID/ai/$JOB_ID" \
    -H "Authorization: Bearer $OWNER" \
    | node -e "const d = JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.status);")
  if [ "$AI_STATUS" = "done" ] || [ "$AI_STATUS" = "error" ]; then
    break
  fi
  sleep 0.3
done
test "$AI_STATUS" = "done" && echo "   PASS: AI job completed ($JOB_ID)"

echo "8. Verifying anchored AI connectors use fromId/toId..."
curl -sf "$BASE_URL/api/boards/$BOARD_ID/objects" \
  -H "Authorization: Bearer $OWNER" \
  | node -e "const d = JSON.parse(require('fs').readFileSync(0,'utf8')); const ok = (d.objects || []).some(o => o.type === 'connector' && o.fromId && o.toId); if (!ok) { console.error('Missing anchored connector with fromId/toId'); process.exit(1); }" \
  && echo "   PASS: AI connectors use fromId/toId"

echo "=== ALL EVAL CHECKS PASSED ==="