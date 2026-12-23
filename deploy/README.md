# Home server deploy (systemd)

Prod: `/opt/sui-lp-dashboard`, user `sui-lp`, Node 22.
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

File (verified on server): `/opt/sui-lp-dashboard/sui-lp-tracker/.env`  
(`EnvironmentFile=` in all units — **not** the repo root.)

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

Never commit values.

## One-time install

```bash
sudo useradd -m sui-lp   # if needed
sudo mkdir -p /opt/sui-lp-dashboard && sudo chown sui-lp:sui-lp /opt/sui-lp-dashboard
sudo -u sui-lp git clone https://github.com/kulishdenis-Tech/sui-lp-dashboard /opt/sui-lp-dashboard
cd /opt/sui-lp-dashboard
sudo -u sui-lp npm ci
# create /opt/sui-lp-dashboard/sui-lp-tracker/.env (see table above)
sudo -u sui-lp bash -lc 'cd sui-lp-tracker && npm run build'
chmod +x /opt/sui-lp-dashboard/deploy/bin/update.sh

sudo cp /opt/sui-lp-dashboard/deploy/systemd/*.service \
        /opt/sui-lp-dashboard/deploy/systemd/*.timer \
        /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now \
  sui-lp-dashboard.service \
  sui-lp-worker.service \
  sui-lp-autopilot.service \
  sui-lp-snapshot.timer \
  sui-lp-history.timer \
  sui-lp-update.timer
```

Dashboard: `http://<tailscale-host>:4173`.

## Units (verified vs server)

| Unit | Role |
|------|------|
| `sui-lp-dashboard.service` | `WorkingDirectory=…/sui-lp-tracker`, `serve:prod` `:4173` |
| `sui-lp-autopilot.service` | Autopilot bot, `AUTOPILOT_MODE=MONITOR_ONLY`, loopback `:5191` (no signing, no API keys). Without it `/api/autopilot/*` returns **502**: live Cetus fees on the LP tab, Build and Markets stop updating. State: `_local/autopilot.db.json`. Built and restarted by the worker after each deploy (`autopilotSync.ts`); state and errors: `GET /api/deploy-status` |
| `sui-lp-worker.service` | `Nice=10`, `Restart=always`, `RestartSec=10` |
| `sui-lp-snapshot.timer` | every **5 min** → `snapshot:once` + health |
| `sui-lp-history.service` | oneshot, `Nice=10`, `TimeoutStartSec=1800`, `npm run lp-history:sync` |
| `sui-lp-history.timer` | `OnBootSec=3min`, `OnUnitActiveSec=15min`, `Persistent=true` |
| `sui-lp-update.timer` | every **10 min** → `deploy/bin/update.sh` |

### Remove the history TimeoutStartSec=600 drop-in (after v2.5.15)

On the server there was a temporary override (~10 min) because `lp-history:sync` sat on undici keep-alive (~4m54s after work) instead of exiting promptly.

After this code is on master and units are refreshed:

```bash
# list drop-ins
systemctl cat sui-lp-history.service
# typical path:
sudo rm -rf /etc/systemd/system/sui-lp-history.service.d
# re-copy unit from repo (TimeoutStartSec=1800 safety net only)
sudo cp /opt/sui-lp-dashboard/deploy/systemd/sui-lp-history.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl restart sui-lp-history.timer
# confirm no 600 override remains:
systemctl show sui-lp-history.service -p TimeoutStartUSec
```

Expected: `TimeoutStartUSec=30min` (1800s), not 10min.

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

Older units lived under `sui-lp-tracker/deploy/`. Prefer this top-level `deploy/` tree.
