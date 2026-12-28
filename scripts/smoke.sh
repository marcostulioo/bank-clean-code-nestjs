#!/usr/bin/env bash
# Walks the main flows of a running API and stops at the first mismatch.
# Usage: scripts/smoke.sh [base-url]   (default: $BASE_URL, then http://127.0.0.1:3000)
# Needs bash, curl and Node (it parses the JSON). Every run registers a new user, so it can run any number of times
# against the same database.
set -euo pipefail

BASE_URL="${1:-${BASE_URL:-http://127.0.0.1:3000}}"
BASE_URL="${BASE_URL%/}"
PASSWORD='correct horse battery'

STATUS=''
HEADERS=''
BODY=''

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

step() {
  echo "ok: $*"
}

# request METHOD PATH [TOKEN] [JSON_BODY] [IDEMPOTENCY_KEY]; fills STATUS, HEADERS and BODY.
request() {
  local method="$1" path="$2" token="${3:-}" payload="${4:-}" key="${5:-}"
  local args=(--silent --show-error --max-time 15 --request "$method" --dump-header - --write-out $'\n%{http_code}')
  [[ -n "$token" ]] && args+=(--header "Authorization: Bearer $token")
  [[ -n "$key" ]] && args+=(--header "Idempotency-Key: $key")
  [[ -n "$payload" ]] && args+=(--header 'Content-Type: application/json' --data "$payload")

  local raw attempt
  for attempt in 1 2; do
    raw="$(curl "${args[@]}" "$BASE_URL$path")" || fail "$method $path: no answer from $BASE_URL"
    STATUS="${raw##*$'\n'}"
    raw="${raw%$'\n'*}"
    HEADERS="${raw%%$'\r\n\r\n'*}"
    BODY="${raw#*$'\r\n\r\n'}"
    # The auth routes allow 5 calls a minute per IP, so many runs in a row hit it: wait once for the
    # window instead of failing.
    if [[ "$STATUS" == 429 && "$attempt" == 1 ]]; then
      local wait
      wait="$(sed -n 's/^[Rr]etry-[Aa]fter: *\([0-9]*\).*/\1/p' <<<"$HEADERS" | head -n 1)"
      echo "rate limited, waiting ${wait:-60}s" >&2
      sleep "${wait:-60}"
      continue
    fi
    break
  done
}

expect_status() {
  [[ "$STATUS" == "$1" ]] || fail "$2: expected status $1, got $STATUS: $BODY"
}

# json_field NAME: the top-level string or number value of that key in BODY, or a failure that says
# what the body was. Call it as a plain assignment (`x="$(json_field a)"`), so a failure stops the run.
json_field() {
  printf '%s' "$BODY" | node -e '
    const [key] = process.argv.slice(1);
    let value;
    try {
      value = JSON.parse(require("node:fs").readFileSync(0, "utf8"))[key];
    } catch {
      process.exit(2);
    }
    if (typeof value !== "string" && typeof value !== "number") process.exit(3);
    process.stdout.write(String(value));
  ' "$1" || fail "answer has no usable \"$1\" (status $STATUS): $BODY"
}

# json_length NAME: how many items the array at that top-level key has.
json_length() {
  printf '%s' "$BODY" | node -e '
    const [key] = process.argv.slice(1);
    let value;
    try {
      value = JSON.parse(require("node:fs").readFileSync(0, "utf8"))[key];
    } catch {
      process.exit(2);
    }
    if (!Array.isArray(value)) process.exit(3);
    process.stdout.write(String(value.length));
  ' "$1" || fail "answer has no array \"$1\" (status $STATUS): $BODY"
}

expect_field() {
  local actual
  actual="$(json_field "$2")"
  [[ "$actual" == "$3" ]] || fail "$1: expected $2 = $3, got '$actual': $BODY"
}

expect_header() {
  grep -qi "^$2: $3" <<<"$HEADERS" || fail "$1: expected header $2: $3"
}

# Prints a random value that is valid as an Idempotency-Key.
new_key() {
  od -An -N16 -tx1 /dev/urandom | tr -d ' \n'
}

# expect_balance ACCOUNT_ID CENTS MESSAGE
expect_balance() {
  local actual
  request GET "/v1/accounts/$1" "$TOKEN"
  expect_status 200 "read account $1"
  actual="$(json_field balanceInCents)"
  [[ "$actual" == "$2" ]] || fail "$3: account $1 has $actual, expected $2"
}

# expect_entries ACCOUNT_ID COUNT
expect_entries() {
  local actual
  request GET "/v1/accounts/$1/statement" "$TOKEN"
  expect_status 200 "statement of $1"
  actual="$(json_length items)"
  [[ "$actual" == "$2" ]] || fail "statement of $1: expected $2 entries, got $actual: $BODY"
}

request GET /health/ready
for _ in $(seq 1 30); do
  [[ "$STATUS" == 200 ]] && break
  sleep 1
  request GET /health/ready
done
expect_status 200 'ready'
step 'ready'

EMAIL="smoke-$(new_key)@example.com"
request POST /v1/auth/register '' "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}"
expect_status 201 'register'
request POST /v1/auth/login '' "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}"
expect_status 200 'login'
TOKEN="$(json_field accessToken)"
[[ -n "$TOKEN" ]] || fail "login: no access token: $BODY"
step 'register and login'

request POST /v1/accounts "$TOKEN"
expect_status 201 'open first account'
FROM="$(json_field id)"
request POST /v1/accounts "$TOKEN"
expect_status 201 'open second account'
TO="$(json_field id)"
[[ -n "$FROM" && -n "$TO" && "$FROM" != "$TO" ]] || fail 'two different account ids expected'
step 'two accounts'

DEPOSIT_KEY="$(new_key)"
request POST "/v1/accounts/$FROM/deposits" "$TOKEN" '{"amountInCents":10000}' "$DEPOSIT_KEY"
expect_status 201 'deposit'
expect_field deposit balanceAfterInCents 10000
step 'deposit'

request POST "/v1/accounts/$FROM/deposits" "$TOKEN" '{"amountInCents":10000}' "$DEPOSIT_KEY"
expect_status 201 'repeated deposit'
expect_header 'repeated deposit' Idempotency-Replayed true
expect_balance "$FROM" 10000 'a repeated deposit key moved money twice'
step 'repeated deposit key answers from the first request'

request POST "/v1/accounts/$FROM/deposits" "$TOKEN" '{"amountInCents":100}'
expect_status 400 'deposit without Idempotency-Key'
step 'deposit without Idempotency-Key is refused'

TRANSFER_KEY="$(new_key)"
TRANSFER="{\"destinationAccountId\":\"$TO\",\"amountInCents\":2500}"
request POST "/v1/accounts/$FROM/transfers" "$TOKEN" "$TRANSFER" "$TRANSFER_KEY"
expect_status 201 'transfer'
expect_field transfer balanceAfterInCents 7500
request POST "/v1/accounts/$FROM/transfers" "$TOKEN" "$TRANSFER" "$TRANSFER_KEY"
expect_status 201 'repeated transfer'
expect_header 'repeated transfer' Idempotency-Replayed true
expect_balance "$FROM" 7500 'a repeated transfer key took money twice from the source'
expect_balance "$TO" 2500 'a repeated transfer key credited the destination twice'
step 'transfer, and a repeated key moves money once'

expect_entries "$FROM" 2
expect_entries "$TO" 1
step 'statements'

request GET /v1/accounts
expect_status 401 'accounts without a token'
request GET "/v1/accounts/$FROM/statement"
expect_status 401 'statement without a token'
step 'no token, no access'

echo 'smoke passed'
