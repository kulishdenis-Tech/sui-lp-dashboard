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

BOT_UNIT="sui-lp-autopilot.service"
BOT_BUILT="$ROOT/_local/autopilot-built.sha"

bot_installed() { [[ "$(systemctl list-unit-files "$BOT_UNIT" 2>/dev/null || true)" == *"$BOT_UNIT"* ]]; }

bot_pid() { systemctl show -p MainPID --value "$BOT_UNIT" 2>/dev/null || echo 0; }

# systemctl needs a polkit/sudo rule per unit; the bot was added later than the others and may have none.
# It runs as this same user with Restart=always, so stopping the process makes systemd start the new code.
restart_bot() {
  if systemctl restart "$BOT_UNIT" 2>/dev/null; then
    log "autopilot restarted"
    return 0
  fi
  local pid
  pid="$(bot_pid)"
  if [[ "$pid" =~ ^[1-9][0-9]*$ ]] && kill -TERM "$pid" 2>/dev/null; then
    log "autopilot: no right to restart the unit — stopped pid $pid, systemd starts it again"
    return 0
  fi
  log "WARN: autopilot not restarted (not running, or no rights)"
}

build_bot() {
  log "build autopilot"
  if (cd "$ROOT" && npm run build:autopilot); then
    mkdir -p "$ROOT/_local" && git -C "$ROOT" rev-parse HEAD > "$BOT_BUILT"
  else
    log "WARN: autopilot build failed"
    return 1
  fi
}

# True when the running bot started before its code was built.
bot_is_stale() {
  local pid age built
  pid="$(bot_pid)"
  [[ "$pid" =~ ^[1-9][0-9]*$ ]] || return 1
  age="$(ps -o etimes= -p "$pid" 2>/dev/null | tr -d ' ')"
  [[ "$age" =~ ^[0-9]+$ ]] || return 1
  built="$(stat -c %Y "$BOT_BUILT" 2>/dev/null || echo 0)"
  (( $(date +%s) - age < built ))
}

# Runs on every timer tick: a bot left on old code (failed build or restart) is caught within 10 min.
heal_bot() {
  bot_installed || return 0
  if [[ "$(cat "$BOT_BUILT" 2>/dev/null || true)" != "$(git rev-parse HEAD)" ]]; then
    build_bot || return 0
  fi
  if bot_is_stale; then restart_bot; fi
}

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
  heal_bot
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
if bot_installed; then
  build_bot || true
fi

log "restart dashboard + worker"
systemctl restart sui-lp-dashboard.service || rollback "dashboard restart failed"
systemctl restart sui-lp-worker.service || log "WARN: worker restart failed (may be disabled)"
if bot_installed; then restart_bot; fi

# Give serve:prod a moment to bind :4173
sleep 3

log "health check $HEALTH_URL"
if ! curl -fsS --max-time 15 "$HEALTH_URL" >/dev/null; then
  rollback "health check failed"
fi

log "ok after=$(git rev-parse --short HEAD)"
exit 0
