# Harness / release notes — 2.5.17

**Branch:** `fix/server-cleanup-2.5.17`  
**Scope:** data fixes + Cetus page_cap resume + Vercel/Windows cleanup + Activity dates + Vite chunks  
**Not run:** live `--full` fixture (no merge/deploy this PR)

## Data

| Item | Result |
|------|--------|
| Cetus closed without withdraw value | PnL/ROI → `NaN`, `partialHistory`; UI "—" / partial (not −100%). Enricher no longer coerces NaN→0. |
| Bluefin open before enrich | Seeds `NaN` + `historyPartial`; PnL cell "—" + tip. Strip KPI includes Bluefin once enriched (`aggregateOpenMetrics`). |
| LP tab vs Overview LP Value | Strip label **LP Value (excl. vaults)**; tip explains Overview includes vaults/Aftermath. |

## Sync

| Item | Result |
|------|--------|
| Cetus `page_cap` | Sender `nextCursor` saved to `_local/cetus-page-cursor.json` (Node); next `lp-history:sync` resumes. Cleared when scan completes. |

## Cleanup

Removed: `vercel.json`, `scripts/vercel-env-*.ps1`, `deploy-now.bat`, `push.sh`, `api/cron/portfolio-snapshot.ts`, `server/build-cron.mjs`, `api/_lib/*-bundle.mjs`, `qa-screenshots/`, `cronEntry` / `cronBundle.test`.  
Renamed: `api/_lib/vercelRequest.ts` → `httpRequest.ts`.  
Build: `tsc -b && vite build` (no cron bundling). `pool-quote` imports source `quotePoolImpact`.

## UX / perf

- Activity: `formatActivityDateTime` / `formatActivityDate` (uk-UA, Europe/Kyiv).
- Vite `manualChunks`: `appStore`, `vendor-mysten`, `vendor-react`, `vendor`.

## Checks

- `tsc`: pass  
- `vitest`: **647** passed  
- `build`: pass  

## Follow-up (human)

- Merge when ready (auto-update ≤10m).  
- After deploy: confirm history drop-in `TimeoutStartSec=600` already removed (2.5.15 README).  
- Optional: live fixture `--full` for closed Cetus NaN / Bluefin enrich samples.
