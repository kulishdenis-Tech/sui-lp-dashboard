#!/usr/bin/env bash
# Auto-update home-server install: pull master → npm ci → build → restart → health check → rollback.
# Invoked by sui-lp-update.service. No secrets in this file.
set -euo pipefail

ROOT="${SUI_LP_ROOT:-/opt/sui-lp-dashboard}"
TRACKER="$ROOT/sui-lp-tracker"
HEALTH_URL="${SUI_LP_HEALTH_URL:-http://127.0.0.1:4173/}"
LOCK_DIR="${TMPDIR:-/tmp}/sui-lp-update.lock"

log() { printf '[sui-lp-update] %s\n' "$*"; }

if ! mkdir "$LOCK_DIR" 2>/dev/null; then
  log "another update is running — skip"
  exit 0
fi
trap 'rmdir "$LOCK_DIR" 2>/dev/null || true' EXIT

cd "$ROOT"

if [[ ! -d .git ]]; then
  log "ERROR: $ROOT is not a git checkout"
  exit 1
fi

BEFORE="$(git rev-parse HEAD)"
log "before=$BEFORE"

# CONFIRM ON SERVER: remote branch name if not origin/master
git fetch --quiet origin
LOCAL="$(git rev-parse HEAD)"
REMOTE="$(git rev-parse origin/master)"
if [[ "$LOCAL" == "$REMOTE" ]]; then
  log "already up to date"
  exit 0
fi

log "pull origin/master ($LOCAL → $REMOTE)"
git merge --ff-only origin/master

rollback() {
  local reason="$1"
  log "ROLLBACK: $reason → $BEFORE"
  git reset --hard "$BEFORE"
  (cd "$ROOT" && npm ci) || true
  (cd "$TRACKER" && npm run build) || true
  systemctl restart sui-lp-dashboard.service || true
  systemctl restart sui-lp-worker.service || true
  exit 1
}

log "npm ci"
npm ci || rollback "npm ci failed"

log "build"
(cd "$TRACKER" && npm run build) || rollback "build failed"

# Autopilot bot (read-only :5191 — live Cetus fees, Build/Markets). Non-fatal: the dashboard works without it.
if systemctl list-unit-files sui-lp-autopilot.service >/dev/null 2>&1; then
  log "build autopilot"
  (cd "$ROOT" && npm run build:autopilot) || log "WARN: autopilot build failed"
fi

log "restart dashboard + worker"
systemctl restart sui-lp-dashboard.service || rollback "dashboard restart failed"
systemctl restart sui-lp-worker.service || log "WARN: worker restart failed (may be disabled)"
systemctl restart sui-lp-autopilot.service 2>/dev/null || log "WARN: autopilot not restarted (unit missing or disabled)"

# Give serve:prod a moment to bind :4173
sleep 3

log "health check $HEALTH_URL"
if ! curl -fsS --max-time 15 "$HEALTH_URL" >/dev/null; then
  rollback "health check failed"
fi

log "ok after=$(git rev-parse --short HEAD)"
exit 0
