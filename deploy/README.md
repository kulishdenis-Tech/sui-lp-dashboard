# Home server deploy (systemd)

Prod runs on a Linux box at `/opt/sui-lp-dashboard` as user `sui-lp` (Node 22).
Code tracks `origin/master` — `sui-lp-update.timer` pulls every ~10 minutes.
Do **not** put `.env`, API keys, or wallet nicknames in git.

## Layout

```
deploy/
  systemd/   # unit files → /etc/systemd/system/
  bin/update.sh
  README.md
```

## Required env (names only)

File: `/opt/sui-lp-dashboard/.env` (loaded via `EnvironmentFile=`).

| Variable | Used by |
|----------|---------|
| `SUPABASE_URL` | snapshot, lp-history, dashboard API |
| `SUPABASE_SERVICE_ROLE_KEY` | same |
| `WATCH_WALLETS` | snapshot + lp-history sync |
| `WORKER_ADDRESSES` | overview worker (comma-separated); else nicknames file keys |
| `COINGECKO_API_KEY` | prices |
| `OKX_API_KEY` / `OKX_SECRET_KEY` / `OKX_PASSPHRASE` | OKX proxy |
| `VITE_BLOCKVISION_API_KEY` | optional gRPC/GraphQL |
| `VITE_SUI_GRPC_URL` / `VITE_SUI_GRAPHQL_URL` | optional |
| `SUI_RPC_URLS` | optional JSON-RPC failover |
| `SYNC_HARD_TIMEOUT_MS` | optional lp-history watchdog (default 25m) |
| `LP_HISTORY_FULL_RESYNC` | optional `1` for full closed re-enrich |
| `PORT` | dashboard (default 4173 via unit) |
| `WORKER_INTERVAL_MS` | optional overview poll interval |

Never commit values. `# CONFIRM ON SERVER` in units marks paths that may differ (e.g. `.env` under `sui-lp-tracker/`).

## One-time install

```bash
sudo useradd -m sui-lp   # if needed
sudo mkdir -p /opt/sui-lp-dashboard && sudo chown sui-lp:sui-lp /opt/sui-lp-dashboard
sudo -u sui-lp git clone https://github.com/kulishdenis-Tech/sui-lp-dashboard /opt/sui-lp-dashboard
cd /opt/sui-lp-dashboard
sudo -u sui-lp npm ci
# create /opt/sui-lp-dashboard/.env (see table above)
sudo -u sui-lp bash -lc 'cd sui-lp-tracker && npm run build'
chmod +x /opt/sui-lp-dashboard/deploy/bin/update.sh

sudo cp /opt/sui-lp-dashboard/deploy/systemd/*.service \
        /opt/sui-lp-dashboard/deploy/systemd/*.timer \
        /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now \
  sui-lp-dashboard.service \
  sui-lp-worker.service \
  sui-lp-snapshot.timer \
  sui-lp-history.timer \
  sui-lp-update.timer
```

Dashboard: `http://<tailscale-host>:4173`.

## Units

| Unit | Role |
|------|------|
| `sui-lp-dashboard.service` | `serve:prod` on `:4173` |
| `sui-lp-worker.service` | overview cache writer |
| `sui-lp-snapshot.timer` | every **5 min** → `snapshot:once` + health |
| `sui-lp-history.timer` | every **15 min** → `lp-history:sync` (`TimeoutStartSec=1800`) |
| `sui-lp-update.timer` | every **10 min** → `deploy/bin/update.sh` |

`sui-lp-history.service` uses a 30-minute `TimeoutStartSec` as a safety net only.
The sync script exits on its own (`process.exit` + `SYNC_HARD_TIMEOUT_MS`); a 10-minute patch is not required after v2.5.15.

## Check

```bash
systemctl list-timers 'sui-lp-*'
systemctl status sui-lp-dashboard.service sui-lp-worker.service
journalctl -u sui-lp-history.service -n 80 --no-pager
journalctl -u sui-lp-update.service -n 80 --no-pager
journalctl -u sui-lp-snapshot.service -n 50 --no-pager
curl -fsS http://127.0.0.1:4173/ >/dev/null && echo ok
cd /opt/sui-lp-dashboard/sui-lp-tracker && npm run snapshot:health
```

## Manual update / rollback

Prefer the timer. Manual:

```bash
sudo -u sui-lp /opt/sui-lp-dashboard/deploy/bin/update.sh
```

Rollback (update.sh does this automatically on failed build/health):

```bash
cd /opt/sui-lp-dashboard
git reset --hard <good-sha>
npm ci
cd sui-lp-tracker && npm run build
sudo systemctl restart sui-lp-dashboard.service sui-lp-worker.service
```

## Legacy path

Older units lived under `sui-lp-tracker/deploy/`. Prefer this top-level `deploy/` tree going forward.
