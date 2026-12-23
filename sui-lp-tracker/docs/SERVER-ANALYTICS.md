# Server analytics (Supabase)

Фонові знімки портфеля та LP history для адрес з `WATCH_WALLETS` / `WORKER_ADDRESSES` на **домашньому сервері** (systemd). Див. також root [`deploy/README.md`](../../deploy/README.md).

## 1. Supabase

1. [supabase.com](https://supabase.com) → New project.
2. **SQL Editor** → виконай `supabase/schema.sql` (таблиці + seed).
3. **Project Settings → API**:
   - `SUPABASE_URL` = Project URL
   - `SUPABASE_SERVICE_ROLE_KEY` = `service_role` (secret, лише server-side)

## 2. Env на сервері

Файл: `/opt/sui-lp-dashboard/sui-lp-tracker/.env` (не в git).

| Variable | Role |
|----------|------|
| `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` | snapshots, lp-history, visits |
| `WATCH_WALLETS` | snapshot + lp-history sync |
| `WORKER_ADDRESSES` | overview worker |
| `COINGECKO_API_KEY` / `OKX_*` | prices / proxy |

## 3. Timers (prod)

| Unit | Interval | Command |
|------|----------|---------|
| `sui-lp-snapshot.timer` | ~5 min | `npm run snapshot:once` |
| `sui-lp-history.timer` | ~15 min | `npm run lp-history:sync` |
| `sui-lp-update.timer` | ~10 min | `deploy/bin/update.sh` |

Локально: `npm run snapshot:once` / `npm run lp-history:sync`.

## 4. Deploy / build

`npm run build` → `tsc -b && vite build` (SPA). Cron/Vercel bundles removed in 2.5.17.

Після `git pull` на сервері auto-update підхоплює master (health-check + rollback).

## API

- `GET /api/snapshots?wallet=0x…&range=7d`
- `GET /api/snapshots?wallet=0x…&format=packed[&since=<ms>]` — уся історія компактно (рядки-масиви, старі точки проріджені) або лише нові точки; так читає дашборд
- `POST /api/snapshots` — upsert клієнтських знімків
- `POST /api/visits` / `GET /api/visits?viewer=0x…`
- `GET /api/lp-history?wallet=0x…&status=closed|open|all`
- Schema: `supabase/lp-history.sql`, `supabase/app-visits.sql` (також у `schema.sql`)

## LP history

- Incremental closed (відомі в Supabase не пере-enrich). Full: `LP_HISTORY_FULL_RESYNC=1`
- Incomplete/truncated: не wipe closed; Cetus `page_cap` зберігає Sender cursor у `_local/cetus-page-cursor.json`
- Wallets sync послідовно

## Ліміти

- Snapshot / history / update — лише systemd на home server (не Vercel cron).
- RPC: public nodes + failover (`SUI_RPC_URLS`); при 429 зменш concurrency.
