#!/usr/bin/env bash
set -euo pipefail

# npm ci installs the lockfile version. Retry the full install after a mirror failure.
readonly max_attempts=3
for ((attempt = 1; attempt <= max_attempts; attempt++)); do
  if ./node_modules/.bin/playwright install --with-deps chromium; then
    exit 0
  else
    status=$?
  fi

  if (( attempt == max_attempts )); then
    printf 'Chromium installation failed after %s attempts (exit %s).\n' "$attempt" "$status" >&2
    exit "$status"
  fi

  delay=$((attempt * 15))
  printf 'Chromium installation attempt %s/%s failed (exit %s). Retrying in %s seconds.\n' "$attempt" "$max_attempts" "$status" "$delay" >&2
  sleep "$delay"
done
