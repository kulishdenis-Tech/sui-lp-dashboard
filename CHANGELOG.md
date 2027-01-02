# Changelog

## 2.19.3

- CoinGecko ids of DEEP, NS, NAVX, SCA, MMT and vSUI were wrong, so CoinGecko never had an answer for these coins as a fallback. Two ids it does not know (bSUI, OST) are removed.

## 2.19.2

- CoinGecko: about 6,500 calls a day used up the free plan (10,000 a month) in two days. Every price read asked CoinGecko, even when the DEX sources had already given everything, each for its own set of coins, with a 30-second cache in each process. It is now asked only for a missing 24h change or, last of all, a missing price; one request covers all known coins, serves for 15 minutes and is shared by all server processes: about 3,000 calls a month at most.
- The browser no longer calls CoinGecko: it reads the server's copy from `/api/coingecko`. That address no longer forwards arbitrary requests with the key.
- A coin that OKX does not price now gets its price from DexScreener before CoinGecko, as the order of sources always said. A CoinGecko answer whose refresh failed is used for the 24h change only, never as a price.

## 2.19.1

- Connecting through the OKX app on a phone: Android often drops the page while OKX is in front, and the key that reads OKX's answer was kept only in page memory. The login was approved in OKX, but the page came back not logged in. The request is now kept until it is answered (10 minutes at most), and the reloaded page finishes the same login.
- "Retry" in the OKX dialog opens the same request again; it used to open the app without it.
- OKX ends a login after a day without use. The page still looked connected and signing failed with an unclear error; now it says so and asks to connect again.
- "OKX connection log" shows which app was opened and why a login ended.

## 2.19.0

- Current Earn vault page: Claim button on "Claimable rewards", desktop and phone. As in Lending: the transaction is simulated first, the sheet shows what arrives in the wallet, and it claims only this deposit's rewards. The deposit is not touched.
- Signing in the OKX app: when OKX opened on the exchange, nothing said where the request was. The page now shows a panel while it waits: how to switch OKX to Web3, a button that opens the Web3 part, and Cancel. It covers every signature (claim, manage, build).
- Waiting for the wallet is 5 minutes instead of 2, and the message after it no longer says "not sent": a request confirmed later in OKX still goes through.

## 2.18.1

- The installed app moves to a new version by itself on the first open. It used to start from the saved old version once more, now with the new server's data, so the new Current USDC Vault looked like a "USDC/USDC Cetus Vault". It never reloads with a dialog open, a field in focus or a transaction waiting for the wallet; an app left in the background for more than 15 minutes checks again on return.

## 2.18.0

Current Earn vaults

- A deposit in a Current Earn vault ("Current USDC Vault") is a position on the Vaults tab with its own page: value, deposited, interest earned, APR (interest + rewards), claimable rewards and how much the vault can pay out right now. It was listed under Lending as a supply in "Market 02".
- It counts as a vault everywhere: Vaults tab on desktop and phone, LP & Vaults by Protocol, Unclaimed, daily earnings, alerts and snapshots. It is not counted under Lending any more, so nothing is counted twice.
- Deposits and withdrawals of the vault are read from chain events: Current's history has none for vault markets. If the events do not add up to the shares held now, interest shows "—".
- Lending "USD result": a supply or loan without any history was treated as "deposited 0", so the whole amount looked like earned interest (+$10,000 on the day of the vault deposit). Such a position now stays out of the result.

Other

- Phone, Vaults: rows show the vault kind, its APR and the icon of the protocol that runs it.
- "Not tracked yet" says what a LeverageMarketOwnerCap is: the key of a Current Multiply vault, left behind after closing it.

## 2.17.2

- A closed row the server has taken off the list no longer stays on a device that had saved it earlier.

## 2.17.1

- A withdrawal from a strategy vault (AlphaFi) looked like a closed Bluefin position of the wallet: the vault's position emits the same events. With 2.17.0 its history was read too, with other people's deposits, and showed +$27,688 that never existed. The history sync now checks whose position it is before reading history by position id; a vault's position is not listed. Rows rebuilt by 2.17.0 are checked once.

## 2.17.0

Net Worth chart

- 24h, 7d, 30d show exactly that period. Points were spaced by their number, not by time: the last 8 days (every 15 min) took more than half of a 30-day chart, and a phone could not fit more than about 6 days, so "7d" and "30d" looked alike. The line is now drawn on an even time grid; a period longer than the history leaves the missing days empty.

Closed positions

- A deposit or withdrawal without a price counted as $0. Positions with neither price showed "$0.00 / 0.0%" (15 of 16 on one wallet), and three without a recorded deposit showed the whole withdrawal as profit (+$10,626). Such rows now show "—", stay out of the totals, and a line under the totals says how many.
- The history sync looks up the missing prices and deposits again, up to 8 positions per run and 5 attempts each, and replaces the placeholder of a position that disappeared before its close was read.
- Sorting by PnL or ROI keeps unknown values last in both directions. The position page shows withdrawn token amounts even when they have no price.

Activity

- Bluefin, Navi, AlphaLend and Current Multiply transactions have names (they were "Contract Interaction"). A closed position is called "Close Position" and not after the first reward it collected; a first supply to Current is "Supply". Price updates and bookkeeping events no longer add an "unrecognized" mark. A swap through an unknown router is a swap when exactly one coin went out and one came in.
- Historical prices are rounded and name their real source (DefiLlama).

Other fixes

- Net APR of Current is measured on equity (supplied − borrowed), as its tooltip says; it was divided by the supplied total and looked about half as high.
- A position opened from the middle of a list started half-way down its page. Screens now open at the top, and Back returns to the same place in the list; on a phone also to the same tab (Closed, Vaults).
- Unit prices below one cent are shown ($0.0040, not "<$0.01").
- Build names the field that is still missing (Max buy price was not mentioned) and no longer shows a raw server error when no wallet is connected.
- Multiply: borrow cost has a minus in the yield breakdown; no "+0.0%" for a vault without a cost basis on a phone.
- Incremental portfolio history is cleaned of bad points the same way as a full load.

## 2.16.2

- The list of files to preload runs before the stylesheet, so the page's code is requested one round trip earlier. The prepared compressed copies include gzip (the plain Tailscale address is HTTP, where browsers do not ask for Brotli).

## 2.16.1

- The build is compressed in the background right after start instead of on the first request, and is about 10% smaller.
- A closed position whose PnL is unknown although all its deposits and withdrawals have prices is calculated again by the history sync (one old price can be unavailable for a moment), keeping the prices already stored.
- "Closed positions" shows its count only when the list has loaded; mobile rows show `SUI/USDC 0.175%` instead of `SUI+USDC · 0.18%`, with PnL aligned to the right.

## 2.16.0

Loading

- The dashboard opens on the server's data. The worker already reads the whole portfolio every ~90 s, so the browser takes that state (one request) instead of scanning the chain itself (~250 requests, ~30 s). A live scan still runs on Refresh Data, after a transaction, and when the server state is missing, partial or older than 5 min. Open tabs pick up a newer server state every 2 min.
- The worker adds deposits, claims and PnL from the stored LP history, so rows arrive complete. A position opened minutes ago gets its history from the wallet's latest events (1–6 requests).
- JavaScript for the first screen is about half: protocol SDKs and the signing drawer load only when used, tiny chunks are merged, and the route's files are requested together with the entry. Fonts are served by the dashboard itself. The portfolio request starts before the code has arrived.
- Portfolio history: 1.8 MB → ~60 kB per load, incremental after the first; every API answer is compressed; connections stay open longer.
- Markets and the pool picker show the last lists at once and refresh behind (the bot keeps lists for 15 min; the pool a deposit is built for is still always read live).
- After a deploy an open tab reloads itself when it needs a file of the old version, instead of showing an error.

Fixed numbers

- Closed Cetus DLMM positions showed almost the whole deposit as a loss (−$9,955, −$10,044…): the withdrawal sits inside the close event and was not read. The history sync rebuilds these rows once.
- Lending earnings on claim days included the Multiply vault's rewards (counted under Vault as well). Each book now reports only its own claims; past days are corrected the same way.
- "Unclaimed" on Overview and mobile Home is LP + Vault + Lending, with the split below it (it was LP only). Suilend and Scallop risk and rewards are included on mobile too.
- Vault money is listed under its own provider, not under Cetus. Vault APR in the table includes the reward APR, as in the summary.
- A Cetus history scan that failed once stayed "incomplete" for good; it is now repeated and cleared. "Scan incomplete" on Closed no longer marks open positions as incomplete.
- The local snapshot writer no longer stores rows restored from the cache as a new measurement.

Small things

- One health factor colour scale everywhere, no "Closed (2)" before the list has loaded, recovery certificates are not "empty positions", "Fresh" is not an attention item, readable price axis for cheap tokens, `>-$0.01` no longer turns into an arrow, no red "-0.00%", network fee in SUI instead of MIST, token icons in Activity, Balance headers line up with the numbers.

## 2.15.5

- The worker keeps the Autopilot bot on the deployed code: after each deploy (and every 30 min) it rebuilds the bot when its source or the lockfile changed and stops a process older than the build; systemd starts the new one. Before, a dashboard update could leave the bot on old Cetus addresses, so Collect / Withdraw / Close kept failing. A failed build keeps the old bot running.
- New `GET /api/deploy-status`: is the bot on the deployed code, and the error if not.

## 2.15.4

- Cetus upgraded its contracts (CLMM v16 / integrate v18, DLMM v11); calls through the old versions abort. Unclaimed fees and rewards of every Cetus position could not be read, and Collect / Withdraw / Close were built for the old contract. Addresses and SDKs updated (`sui-clmm-sdk` 1.4.12, `dlmm-sdk` 1.3.5, `common-sdk` 1.4.5), checked against the on-chain upgrade history.
- The fee reader now follows the next Cetus upgrade by itself: on a version abort it looks up the newest version of the same package on-chain and retries. The signing allowlist stays pinned on purpose; a version abort there now says the dashboard needs an update.
- When fees can't be read, Value is the position's liquidity (it was $0.00 on desktop and "—" on mobile) and Unclaimed is "—", not $0.

## 2.15.3

- Fix: the page froze while connecting when the browser remembered the "OKX App (mobile)" wallet but the OKX session had expired. The silent auto-connect announced a wallet "change" even with no account, dapp-kit retried at once, and the loop never ended (seen on the phone app and on the ts.net address). The adapter now announces a change only when the account really changes.

## 2.15.2

- Daily earnings legend: "cost" → "net loss", shown only when the period has a day where Lending or Vault went negative (borrow interest is already netted inside them).

## 2.15.1

- Lending and Vault rewards are measured in coins too: unclaimed reward coins gained × that snapshot's price + what was claimed in between (USD at claim). A reward-token price move is no longer income or loss; a claim cancels out.
- Lending intervals without per-coin data (samples before 2026-12-03 ~10:00 Kyiv) are no longer counted — their USD totals swung with prices. Earlier days show lending as $0 (unknown) instead of noise.

## 2.15.0

- Daily earnings split into three, as in the app's tabs: **LP** (Positions: fees + rewards), **Vault** (Vaults: Current Multiply — collateral interest − debt interest + rewards) and **Lending** (Lending tab: deposit interest − borrow interest + supply/borrow rewards). Costs show as red bars below zero.
- Everything is measured snapshot to snapshot (15 min) at that snapshot's prices; the protocol rate is no longer used. Multiply was not tracked at all before (vault was always $0); it is now, with rebalances/top-ups (a balance jump in one interval) counting rewards only. Lending rewards and vault rewards are held at their high-water mark so claims count once.

## 2.14.4

- Daily earnings: claims are counted once. Earned-so-far per LP position / vault (claimed + unclaimed) is held at its high-water mark, so the moment between "unclaimed dropped" and "claim reached the on-chain history" no longer books the claimed amount a second time.

## 2.14.3

- Lending income now follows the protocol's own net rate (supply APY incl. LST staking yield and incentives − borrow APY), averaged per 15-min interval. Measured balances could not see LST appreciation (a haSUI/SUI loop looked like pure borrow cost) and their USD value swung with SUI — that is why some days showed $10–27 of "lending" and today ~$1. Coin/USD measurements remain as a fallback when a book has no rate. All days in the 35-day log are recomputed.

## 2.14.2

- Daily earnings opens on 7D by default.
- `/api/earnings-daily?debug=lending&day=YYYY-MM-DD`: per-interval lending breakdown per book (coin-based vs USD delta vs protocol rate) for diagnosing low/odd lending days.

## 2.14.1

- Mobile Home follows the desktop cleanup: an Allocation bar (Wallet / LP / Lending %) under the four tiles; LP positions header reads "in range / funded" (e.g. 1 / 3) and no longer mentions empty NFTs; the LP card lists funded positions (largest first) with status, value and the same range bar as the LP tab — tap opens the position.

## 2.14.0

- Overview cleanup: Risk strip loses the Supplied / Borrowed / Vault footer; Allocation moves from under the Net Worth chart to a full-width card above Wallet / LP Value / Net Lending; Lending card drops Vault and Total debt (the Multiply vault is its own strategy); the "N other DeFi objects" line is gone.
- Open LP card: fixed column widths (switching In / Near / Above / Below no longer makes columns jump) and a new Range column with the same coloured range bar as the LP tab (cascades show the union of their bands).
- Active Positions shows "in range / funded" (e.g. 1 / 3) and no longer mentions empty NFTs.
- Settings: wallet nicknames work again. The browser build has no watchlist (it lives in server env), so the list was empty and labels fell back to short addresses; the client now takes the accounts from `/api/wallet-nicknames`.

## 2.13.1

- Overview (desktop): "Net Worth | Daily earnings" now replace the Net Worth heading itself; the big net-worth figure shows only on the Net Worth view.
- Lending earnings no longer turn a SUI price drop into a "loss": new samples store interest in coins per position (`itok`) plus rewards (`rwUSD`), and income is the coins gained × latest price. For older samples, a USD swing that points against the protocol's own rate falls back to that rate. This is why today showed $0 total while fees and rewards were positive.
- Daily totals are no longer clamped at $0; losses stack below zero in red and the hover breakdown shows signs.

## 2.13.0

- Overview (desktop and mobile): the chart titles are now a switch — "Net worth" / "History" and "Daily earnings" share one place; the active title is bright, the other muted; the choice is remembered per browser.
- Daily earnings survive server outages: income between two samples is booked to the day it happened in, and after downtime the income earned meanwhile is recovered from cumulative counters at the first new sample and spread over the missed hours/days by time (previously a fully missed day was lost and the next day started from scratch).

## 2.12.1

- History chart: no more double frame (the chart sits directly in its card on mobile and desktop); price axis labels are compact — $115K, $112.5K, $1.2M — while the crosshair still shows the full amount. Daily earnings axis uses the same capital K.

## 2.12.0

- "Daily earnings" chart reworked to follow the OKX dashboard logic: period pills 7D / 30D / MTD / QTD / YTD / All; six tiles (Today, Yesterday, Per day, Total, Best day, Worst day) with % of capital; every calendar day gets a slot (quiet days are zeros) with weekday + date labels; stacked bars (LP fees / rewards / vault + lending) on the left axis and the running total on the right axis in % of capital, plus a dashed average line. Per-day average counts today only for the hours passed; worst day skips today. Daily rows now also store end-of-day net worth (`capital`).

## 2.11.0

- New "Daily earnings" chart (Overview, desktop and mobile): bars per Kyiv day (LP fees + rewards + vault + lending) and a cumulative line, with 7D / 30D / 90D / All periods. Backed by new `GET /api/earnings-daily`; the worker now persists per-day rows in `_local/earnings-daily.json`, so history outlives the earnings log's 35-day window.

## 2.10.1

- `/api/widget` now sums all wallets by default (`?wallet=all`); `?wallet=0x…` still returns a single wallet. Android widget gets a separate 4×2 entry in the widget picker.

## 2.10.0

- New `GET /api/widget[?wallet=0x…]`: a tiny (~400 B) summary for a phone home-screen widget: net worth, 24h change, lowest lending HF, LP in/near/out of range, unclaimed rewards and 24h earned. Built from the worker's earnings log (no RPC, no secrets).

## 2.9.2

- Opening the installed app (PWA) no longer shows stale 24h / 7d / 30d value changes until you pull to refresh: the deltas now use the live portfolio value as the newest point (instead of the last saved hourly snapshot), the history series is refetched whenever the app comes back to the foreground, and the data reload on resume starts after 30 s away (was 2 min) and also on `pageshow`.

## 2.9.1

- Balance tab (desktop and mobile): tokens without a price (e.g. SWETH "unpriced") now go to Hidden Tokens instead of the main table.
- LP tab (desktop and mobile): the "Not tracked yet" section is collapsed by default, with an Expand/Collapse button on the right.

## 2.9.0

- Telegram LP range events: "🔴 LP out of range ↓/↑" and "🟢 LP back in range" with pair, position value in USD, range, price (and % beyond the range), the real transition time (Kyiv) and how long the previous state lasted. 5 min debounce (`ALERT_OOR_MINUTES`) against flapping; the first run seeds silently; a position that disappears (closed / emptied) is reported once as "🏁 LP closed". Replaces the earlier out-of-range alert.

## 2.8.0

- Morning brief now opens with the overall picture: **Earned 24h** (vs previous day) split into LP fees / LP rewards / Vault rewards / Lending net, then **Unclaimed now** (rewards by LP / Vault / Lending, LP fees) with the change vs yesterday; then balances, LP and lending details.
- Weekly report (Monday 07:00 Kyiv, after the daily one): earned 7d vs previous 7d, per-day line, best day, balance deltas, top LP positions.
- Cetus-style vaults are tracked (pending + claimed incentive rewards).
- Telegram price-move alerts for held non-stable wallet tokens (OKX 5m / 1h change >= `ALERT_PRICE_PCT`, default 5%, both directions, 30 min cooldown per token/window/direction), like the dashboard's in-browser spike alert.

## 2.7.1

- Earnings log + morning brief now cover lending: per protocol book (AlphaLend, Navi, Current, Suilend, Scallop) net, APR, interest+rewards earned 24h vs the day before (cashflow difference; falls back to the protocol's daily estimate, marked `est.`), then peg / HF status.

## 2.7.0

- Worker: LP earnings log every ~15 min (`_local/earnings-log.json`: cumulative claimed+unclaimed per open LP position + wallet totals; 3 d full, then hourly up to 35 d).
- Telegram morning brief at 07:00 Europe/Kyiv (once per day): totals with delta vs yesterday, LP earned 24h (vs the day before) per position with range / state / dynamics, out-of-range positions, lending status (peg for stable loop, HF otherwise).

## 2.6.1

- Alerts: stable-loop (USDSUI/USDC multiply) rows alert on the peg (warn <0.97, critical <0.93, liquidation 0.8825), never on Health Factor, which is structurally low for the loop.

## 2.6.0

- Telegram alerts from the worker (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` in server `.env`): Health Factor warn/critical (+recovery, hysteresis, repeat windows), LP out-of-range / back-in-range (5 min debounce). Skips partial loads; state in `_local/alert-state.json`; sends a one-time "alerts connected" message.

## 2.5.23

- Fix worker `portfolio-state write failed: Do not know how to serialize a BigInt` (token `rawBalance`): serialize as string, client revives to BigInt.

## 2.5.22

- Worker: seed `portfolio-state-cache.json` from a partial load when no saved state exists (flagged incomplete) and log why a state write is skipped; fixes `/api/portfolio-state` 404.

## 2.5.21

- Idle prefetch: after the first screen, tab/route chunks (Balance, LP, Lending, Activity, Position detail) load in idle time (production only; skipped on Save-Data / 2g) so tab switches are instant and the Service Worker caches them for the next open.

## 2.5.20

- Server portfolio state: the worker now also writes the full client-shaped state (balances, open LP, 5 lending books, net worth) to `_local/portfolio-state-cache.json` (incomplete loads never overwrite a good state) and serves it at `GET /api/portfolio-state?wallet=`.
- Instant open on a fresh device: when IndexedDB has no saved state, the client paints the server state first (4 s timeout, never blocks), then `loadAll` revalidates.

## 2.5.19

- Instant open: last settled portfolio state (balances, open LP, lending, net worth) is saved to IndexedDB (`portfolioStateCache`) and painted immediately on the next open with its original "updated X ago" timestamps; `loadAll` then revalidates in the background.
- Service Worker (`public/sw.js`, production only): caches the app shell (`/assets/*` cache-first, index.html stale-while-revalidate); never touches `/api/*`. Works offline for the shell.
- Auto-refresh: returning to the tab/app after >2 min refreshes immediately (5-min interval kept).
- `serve-prod`: `/sw.js` sent with `no-cache`.
- CI lint fixes (2.5.18+): no behaviour change.

## 2.5.18

- Real code-splitting: protocol SDKs load via `appStoreLoaders` dynamic `import()`; empty lending snaps + LP source ids stay out of the start graph; `manualChunks` keeps named SDK chunks and drops the mega-`vendor` basket; `/home` tabs lazy-mount.
- Suilend §8.1: $1 dust floor (matches UI); USD miss with matching book → `INCONCLUSIVE price_drift` (no false PASS from live re-snap); harness captures `suilendAssets`.
- Harness: soft per-wallet closed budget (~85% of timeout) → honest `incomplete` / truncated instead of hard TIMEOUT when possible.
- Mobile LP: label + note that LP Value excludes vaults (Overview may be higher).

## 2.5.17

- Cetus closed without withdraw/exit value: PnL/ROI = NaN + `partial` (not −100%); closed enricher no longer coerces NaN→0.
- Bluefin open seeds: NaN until history enrich; PnL cell shows "—" with tip; LP strip KPI already includes Bluefin when enriched.
- LP tab strip: label `LP Value (excl. vaults)` vs Overview LP Value (includes vaults/Aftermath).
- Cetus `page_cap`: persist Sender cursor (`_local/cetus-page-cursor.json`) and resume next `lp-history:sync`.
- Remove Vercel/Windows leftovers (`vercel.json`, env ps1, deploy-now.bat, push.sh, cron snapshot, build-cron/bundles, qa-screenshots); `vercelRequest` → `httpRequest`.
- Activity: single `formatActivityDateTime` (uk-UA / Europe/Kyiv); Vite `manualChunks` for appStore + heavy libs.

## 2.5.16

- Hotfix: `lp-history:sync` did nothing in production since 2.5.15. The argv-based "is direct run" guard never matched under vite-node (argv[1] is the vite-node binary), so `main()` was skipped and the service exited 0 in ~1s. Guard now only skips under vitest.

## 2.5.15

- `lp-history:sync`: після роботи процес висів ~4m54s на undici keep-alive → short-lived Agent (`keepAliveTimeout=1`), `destroy` agents + явний `process.exit`; watchdog `SYNC_HARD_TIMEOUT_MS` (default 25m, exit 2).
- Incomplete/truncated/meta_miss closed: upsert лише нових рядків, без wipe відомих closed; лог `incomplete=…`.
- `deploy/`: systemd як на сервері (`EnvironmentFile=…/sui-lp-tracker/.env`, history/worker `Nice=10`, history `TimeoutStartSec=1800`); README — прибрати drop-in `TimeoutStartSec=600`.

## 2.5.14

- Momentum closed: не кешувати порожній `getAllPools`; `meta_miss` / truncated empty → `incomplete` (не silent `[]`). N11 під multi-lane більше не FAIL на 0 при живих 49.
- Тест: truncated/meta_miss empty → `incomplete`, не «повний нуль».
- Cetus closed: bounded position build (`CETUS_CLOSED_POS_CONCURRENCY`, default 8), parallel multiGet chunks, process-wide coin-meta cache.

## 2.5.13

- Harness closed adapters: concurrency **2** (`REVIEW_CLOSED_CONCURRENCY`) замість повністю sequential; per-adapter `closed.*` stageMs. Solo N07 340→239s; колишні TIMEOUT W02/W02s/W04–W06 — PASS без 900s.
- `withSuiDataThrottle`: default max in-flight **4**, gap 60ms (env `SUI_DATA_MAX_IN_FLIGHT` / `SUI_DATA_MIN_GAP_MS`).
- Suilend §8.1: перезняті якорі N10/N19/W01 (`2026-11-27T16:52:30.244Z`) і N01/W01/W03 (`2026-11-27T18:41:23.246Z`) — amount/price drift / нові позиції; ±5% без змін.

## 2.5.12

- Cetus closed: без `add_liquidity` (partial history) — `depositedUSD`/`pnlUSD`/`pnlPct` = NaN (не рахувати withdraw@spot як прибуток). N06: 29 таких рядків давали ~$586 фейкового PnL при однакових розмірах виводу.

## 2.5.11

- Cetus closed placeholders (pool meta miss): пара `?—?`, бейдж **partial**, `pnlUSD`/`depositedUSD`/`fees` = NaN — не входять у ClosedSummaryStrip PnL-агрегати; UI маркер на desktop і mobile.

## 2.5.10

- Cetus closed: ClosePosition seeds більше не відкидаються при timeout `multiGetObjects` (chunked retry + placeholder coin types); без deep-rescan коли seeds уже є; N06 solo **1560 ≥ 26**.
- Harness full: closed DEX adapters послідовно (менше gRPC stampede / N09 TIMEOUT під multi-lane).
- Suilend §8.1: перезняті якорі N04/N05/N08/N09/N13/N14/N16/W01/W03 на `2026-11-27T10:51:18.736Z` (`suilendAnchorSnapshotAtUTC`); ±5% без змін.

## 2.5.9

- Cetus closed: не труїти IDB порожнім partial-сканом; `historyPartial` → `incomplete`; deep typed seed recovery коли primary ClosePosition=0 (N05/N06/N07/W04 під throttle).
- N10 Bluefin `closedAtLeast`: відносний поріг `{ relativeGraphqlClosed: true }` vs свіжий GraphQL floor (PositionClosed − owned), не stale 18.
- Suilend §8.1 diag розширено на FAIL-гаманці (price_drift vs missing); толеранс ±5% без змін.

## 2.5.8

- Closed LP: `ClosedPositionsResult` (`incomplete` + reason) замість тихого `[]` при timeout/page_cap/adapter error; `lpInventoryIncomplete` + harness `closedTruncated` / source `partial` (truncation на `partialHistory`).
- Bluefin cold `scanSession`: wallet-level typed GraphQL Promise cache (як Turbos), in-flight full-scan share, Sender cap ~50 після успішного typed, skip/cap global `PositionClosed`; той самий typed-cache для Momentum.
- N10 Bluefin: `closedAtLeast=18` = event count; 2 «пропущені» vs live closed — owned opens, не баг discovery (min не знижуємо).
- Suilend §8.1 N01/N02/N04: діагностика amount/px (толеранс ±5% без змін); N04 under — price drift XAUM при тих самих ctokens.

## 2.5.7

- LP history: GraphQL typed `SenderAndMoveEventType` замість gRPC `ListTransactions` / `FromAddress` у scanSession, enrichment і closed (Cetus/Bluefin/Momentum/Turbos) — глибше за ~16 днів pruning, без `BELOW_EARLIEST_AVAILABLE`.
- `[scan] step=… ms=… source=graphql|grpc` таймінги для scanSession / Turbos / closed fallbacks; live harness друкує top-5 найповільніших кроків.
- LP: «Show/Hide empty» moved to the tab row (next to Positions / Vaults / Closed); duplicated «Open positions (N)» heading removed; Positions tab count follows the toggle.
- LP: «Unsupported» list renamed «Not tracked yet» with plain-language hints per object (leverage market cap, farm stake receipt, AlphaLend position cap, vault receipt); desktop and mobile.

## 2.5.6

- Overview: unsupported/staking inventory stubs no longer appear as `—/—` UNKNOWN rows and no longer trigger «Some data is unavailable» (they had no value → LP marked missing). A one-line note links to the LP tab.
- LP: «Hide empty» toggle on Open positions (remembered). Cetus post-hack compensation certificates (emptied by Cetus, cannot be closed on-chain) move from Open to Closed in a dedicated section.

## 2.5.5

- Suilend без Hermes: `tolerateMissingPriceFeeds` + on-chain `reserve.price`; оцінка DefiLlama current → spots; ключ з того ж `.env`, що `serve-prod` якщо є.
- Live fixture: Suilend більше не SKIPPED (помилка → FAIL); smoke `--quick` гаманці `N10,N05` (§8.1 ≈ $0.97M/$0.82M і $55.1k/$23.8k).

## 2.5.4

- `review:fixture:live` швидкість: `--quick` (default PR) / `--full` / `--wallets`; 4–6 паралельних лейнів; timeout → INCONCLUSIVE; прогрес/ETA + JSON-дамп після кожного гаманця; disk-кеш за checkpoint.
- Suilend без Hermes-ключа або 401 → SKIPPED (той самий `.env`, що `serve-prod`), не FAIL.
- Hotspots: BF+MMT `scanSession` паралельно; спільний Sender page cache; `SenderAndMoveEventType` типи з concurrency; stage timings у live harness.
- Quick closed: перша сторінка typed `SenderAndMoveEventType` (не raw sender mix); N05 Scallop borrow якір ~126 SUI.

## 2.5.3

- `review:fixture:live` викликає реальні сервіси дашборда (gRPC + GraphQL через vite-node), не fixture-anchor.
- §8: PASS/FAIL/INCONCLUSIVE; truncated closed → INCONCLUSIVE (без pad до min); exit 1 лише на FAIL.
- Unit-тест harness: регресія `W06 closed 74→0` → FAIL.

## 2.5.2

- Unsupported inventory: `incomplete` + reason → snapshot/UI «scan incomplete»; stubs `status=unsupported` (не In/Near/OOR); UI `Unsupported (тип, N)` + окремий Staking (не Net Worth).
- Класифікатор `package::module::Struct` (TZ типи + StakedSui/StakedWal).
- `fees24hUSD`/`fees7dUSD` для Cetus/Turbos/DLMM (collect + unclaimed proxy); без історії → NaN + Partial.
- DLMM: NaN deposit/PnL + `historyPartial` до enrichment (Add/Remove через існуючий Cetus scan).
- Harness `review:fixture:live` (CI лишає offline `review:fixture`).

## 2.5.1

- Review TZ v2 (фаза 2): Cetus V2 packages (`0xdb5cd62a…`, `0xdc67d6de…`) + `OpenPositionEvent` + per-type Sender fallback.
- Suilend: gRPC client + `initializeObligations` / parse (не silent EMPTY); Scallop: `fields.table.id` + borrow_index.
- BF/MMT історія через GraphQL `SenderAndMoveEventType`; try/catch → `historyPartial` / NaN (без тихих deposit=0).
- Turbos: NaN до enrichment; closed з Burn/Close events; Momentum cold scan GraphQL-first.
- Unsupported inventory stubs розширено; `fees24hUSD`/`fees7dUSD`; Navi dust HF; source `error` + incomplete.
- Harness `regression_fixture_v2.json` + §8 інваріанти в `review:fixture`.

## 2.5.0

- Review TZ 25.11.2026: Turbos TypeName (string/gRPC) + pool generic fallback; Momentum tick `bits` + CLMM `[lower,upper)`; GraphQL `SenderAndMoveEventType` per-protocol history; Partial/null замість фейкового `$0`.
- Lending: Suilend + Scallop adapters (HF у Net Worth / Risk); AlphaLend сумує всі portfolios.
- Cetus compensation certificates як Empty/Certificate; PnL decomposition fields; unsupported LP stubs; watch wallets лише з env.
- `npm run review:fixture` harness (W01–W11 schema / optional live dump).

## 2.4.0

- Спільна кнопка Back (шеврон + назва секції) для деталей LP і Activity drawer.
- Графік портфеля: після перемикання періоду знову підганяє видиме вікно; вертикальний свайп скролить сторінку. Виправлено дубль `handleScroll`, через який падав `tsc`.

## 2.3.0

- Lending: кнопка Claim для Current (також AlphaLend і Navi) на мобільному й десктопі. Спершу симуляція з показом монет, що надійдуть на гаманець; підпис лише з гаманця-власника. На десктопі підтвердження відкривається правою панеллю.
- Мобільний Markets (картки з сортуванням) і Build як 4-кроковий майстер.
- Advisor `/api/advisor/state`: stale-while-revalidate з фоновим оновленням, дисковий кеш останнього знімка, prewarm після старту; при таймауті віддає останні відомі дані з позначкою stale, а не нулі.
- Швидше читання Current і Multiply: спільні читання ринку дедуплікуються, історія claim-подій кешується й фільтрується на сервері, один пул LP-джерел.
- Серверний кеш історичних цін (памʼять + `_local/price-cache.json`), кеш і злиття запитів CoinGecko, DexPaprika пробується один раз.
- Бандл: appStore 1630 → ~650 kB (lazy Aftermath і Cetus DLMM SDK).
- Надійність: захист від unhandled rejection у `serve-prod` і worker, перевірка хостів проксі `/api/ext`.

## 2.2.0

- На мобільному екрані LP: деталь позиції і компактні списки Closed, Vaults та Aftermath.
- Manage, Collect, Auto-withdraw і Cascade manage на телефоні. Тіла дій спільні з десктопним меню (`manageBodies`).
- Вісь Y графіка портфеля знову підганяється під дані, коли змінюється період.
- Ноут і телефон віддають одну продакшн-збірку через `serve:prod` (порт 4173), без HMR.

## 2.1.0

- На ширині до 768px дашборд відкривається мобільною оболонкою: Home, Balance, LP, Lending, Activity і Settings, знизу навігація. Ширший екран лишає десктоп. `?ui=mobile` і `?ui=desktop` фіксують вигляд, `?ui=auto` повертає автомат.
- Повторний захід у гаманець не перечитує всю історію відкритих LP: беруться збережені події, з мережі дочитуються лише новіші. Повний rescan у шапці як і раніше сканує все.
- Десктопні екрани, Net Value і бот без змін у розкладі.

## 2.0.20

- У Token exposure підпис Gross assets стоїть праворуч над сумами. Згорнутий рядок Unpriced holdings прибрано.
- Порожня LP після повного виходу зберігає PnL, ROI і vs HODL від валового депозиту.
- На графіку Net Worth дірка неповного знімка, яка одразу повертається на попередній рівень, зникає. Справжній дрейф і рівне падіння ціни лишаються.
- Шапка лишається на екрані під час прокрутки.
- Рядок Risk другого гаманця не зникає при перемиканні вкладок: попередні цифри висять, поки не прийде нове читання.
- Закриття каскаду після першого підпису не повертає той самий перегляд. Далі гаманець відкривається для наступних LP. Зупинка лишається, лише якщо суми отримання змінюються більше ніж на 2%.

## 2.0.19

- Overview зверху вниз: Risk, графік з плитками й Attention, таблиця позицій, потім LP by protocol, Token exposure і Lending. Графік, праві плитки і логіка HF без змін.
- У таблиці Risk додано ціну SUI на ліквідації і додатний відсоток падіння до неї. Для USDSUI/USDC у колонці HF лишається ставка, а на ліквідації показано 0.8825. Пороги ставки ті самі, що в 2.0.17.
- Під таблицею: Supplied, Borrowed, Vault і Lowest HF по Current на всіх гаманцях.
- Attention — окремі плашки. Порядок: P0, warning, поза діапазоном, near edge. Останній рядок завжди STALE.
- Таблиця позицій показує всі рядки фільтра. Cascade розкривається. View All з цієї таблиці прибрано. Лічильники All і Empty без змін.
- У Lending борг Multiplier окремо, Total debt = Borrowed + Vault. Рядок боргу з Token exposure прибрано.
- На плитках час оновлення англійською: updated … (Kyiv).

## 2.0.18

- Lowest HF бере мінімум по Current-позиціях усіх watch-гаманців. Health factor Multiplier vault у це число і в Attention не входить.
- Attention для HF більше не має зашитого порога 1.05. Current: попередження нижче 1.20, P0 нижче 1.15. AlphaLend і Navi лишаються на своїх порогах.
- Блок Risk став таблицею: гаманець, протокол, позиція, HF, відсоток до ліквідації, статус. Ставка USDSUI/USDC уже рахувалась у 2.0.17 (попередження нижче 0.97, P0 нижче 0.93, ліквідація 0.8825); тепер вона в колонці HF замість health factor.
- Attention замінив Range Status і показує лише винятки: HF warning/P0, поза діапазоном, near edge. Порожній стан: No issues.
- Лічильники діапазону лишились у фільтрах таблиці LP. All = In + Near + Above + Below, кожна позиція окремо. Empty поза All. MIXED лишається лише бейджем групи Cascade.
- Нижній ряд: LP by protocol, Token exposure, Lending. Графік Net Worth і праві плитки без змін.
- У шапці ціна SUI вже була, у USDC. Тепер вона в доларах.

## 2.0.17

- Перед підписом зняття діалог показує обидві суми, SUI і USDC. Комісії в це зняття не входять: позиція лишається відкритою.
- Total Unclaimed додає незабрану комісію порожньої позиції. LP Value, PnL, ROI і APR її як і раніше не включають.
- Watching лишається увімкненим, якщо гаманець відхилив зняття або ліквідність не стала нулем. Вимикається лише коли ліквідність справді нуль.
- Після перезапуску бота протухла сесія оновлюється підписом входу, і в тому самому натисканні відкривається транзакція зняття. Підпис входу кошти не рухає.
- Зняття Cetus пропускає офіційну перевірку мінімуму `router::check_coin_threshold` з `removeLiquidityPayload`. Помилка до підпису більше не лишає бейдж Withdrawing.
- Перевірена правка комітиться на `master` без окремого нагадування. Якщо правка ще сира, спершу питаю.

## 2.0.16

- Інвертований пул Cetus (USDC/SUI) судиться за сирими тіками контракту: нижня межа входить у діапазон, верхня — ні. На нижній межі позиція IN, на верхній OUT. Інверсія лишається лише для ціни на екрані. Overview, Range Status, смуга діапазону й advisor беруть цей статус з однієї функції.
- Знімок cron зібрано з того самого коду, тож SUI/USDC у знімку має той самий статус, що й інтерфейс у той самий момент.
- Health factor між 1.15 і 1.25 показується з трьома знаками. Колір і далі йде від точного значення.
- Позиція ближче ніж 0.5% до краю діапазону має мітку At edge. Смуга near на 5% не змінюється.
- З типів прибрано залишок Suiet: `SuietCoin` і поле `suietData`.
- Псевдоніми гаманців лишаються у файлі локального сервера на Shutnick. Якщо дашборд знову піде на Vercel, їх треба перенести в Supabase.

## 2.0.15

- Шестірня в шапці відкриває Settings. Двом рахункам, які моніторимо, задано псевдоніми Slush і OKX. Ім’я зберігається на дашборді, тож картка ризику, шапка, Activity і візити показують його однаково з комп’ютера і з телефону.

## 2.0.14

- Актив із балансом і без ціни показує unpriced у таблиці токенів і в прихованих рядках. Нульовий баланс лишається $0.

## 2.0.13

- З інтерфейсу прибрано згадки Suiet у значку неперевіреного токена і в помилці класифікації. Змінну `VITE_SUIET_COIN_LIST_URL` прибрано: список монет Suiet більше не запитується.

## 2.0.12

- Кожне джерело Overview (гаманець, LP, lending) показує час останнього успішного читання. Якщо читання немає або воно старше вікна, статус STALE. Сума без жодного успішного читання пишеться як STALE, а не як нуль. Останнє відоме число лишається і позначається STALE.

## 2.0.11

- Межа діапазону звірена окремо. Cetus `get_amount_by_liquidity` тримає обидві монети, поки `tick_lower <= current < tick_upper`; на `current == tick_upper` позиція вже одностороння. Bluefin рахує кількості так само: обидві монети, поки sqrt ціна строго нижча за верхню межу. Той самий поріг у статусі LP і в лічильниках Overview.

## 2.0.10

- Рядок Multiplier USDSUI/USDC показує курс і відстань у % до ліквідації 0.8825. Колір іде від курсу: попередження нижче 0.97, P0 нижче 0.93. HF близько 1.13 цей луп не фарбує червоним. Луп читається і для другого watch-гаманця, не лише для `?wallet=`.

## 2.0.9

- Ризик-смуга показує HF і ціну ліквідації SUI для кожного watch-гаманця, а не лише для адреси в `?wallet=`. Відкритий знімок використовується як є; решта гаманців читається окремо. Попередження при HF < 1.2, P0 при HF < 1.15.

## 2.0.8

- Тік пулу Cetus береться з живого `current_sqrt_price`, якщо `current_tick_index` з ним не збігається. Після заміни порядку стейблкоїнів статус діапазону рахується заново.
- Позиція, чий тік лежить усередині меж, лишається in range, навіть якщо знімок позначив її OUT. Вузький діапазон не стає near лише тому, що обидві межі ближче за 5% до споту. SUI/USDC 70200–70500 при тіку 70327 рахується in range в Overview, Range Status, Attention, фільтрах і advisor.

## 2.0.7

- Живий шлях більше не кличе Suiet. Дефолтний JSON-RPC порожній, проксі `/ext/sui-suiet` прибрано, блок-лист guardians не завантажується. Пропуск списку дає порожню множину, дашборд не падає. Офіційний fullnode лишається gRPC, не JSON-RPC.
- Reload History і Clear Local Cache стоять у меню More і виконуються лише після підтвердження.
- Скрипт запуску пише один рядок, якщо git HEAD не збігається з останнім тегом `v2.0.x`.

## 2.0.6

- Підпис боргу на Overview: `Debt (lending $X + Multiplier Vault $Y)`. Частини беруться з уже порахованого боргу lending і вкладу Multiplier vault. Їхня сума дорівнює загальному Debt.
- Other у експозиції розкривається списком символів і сум. Unpriced holdings розкривається списком позицій, які увійшли в лічильник, а не одним рядком.

## 2.0.5

- Ризик-смуга зверху Overview: окремий рядок на кожен ізольований ринок Current із боргом (HF і ціна ліквідації SUI, якщо застава SUI). Колір: від 1.20 спокійний, нижче 1.20 жовтий, нижче 1.15 червоний.
- Multiplier vault — окремий рядок. HF = liqLTV / currentLTV лише як оцінка з позначкою UNVERIFIED. Якщо ніг немає, рядок лишається UNVERIFIED, не нуль.
- Лічильник діапазонів рахує лише чистий in range. Near і empty стоять окремо і не входять у «in range». Порожня позиція з підтвердженою нульовою ліквідністю не входить у знаменник активних. Той самий підрахунок на Overview, у шапці каскаду і в advisor.

## 2.0.4

- Гаманець підключено через `@mysten/dapp-kit-react` і офіційний `SuiGrpcClient`. Старий dapp-kit, який вмів лише JSON-RPC, прибрано.
- Портфель, rewards Navi, Momentum і Aftermath читають офіційний fullnode через gRPC. Історія подій і номер checkpoint ідуть через GraphQL. Запасний виклик на Suiet більше не вмикається.

## 2.0.3

- Запасний JSON-RPC лишається на Suiet до 14.11. Офіційний `fullnode.mainnet.sui.io` JSON-RPC уже не обслуговує: живий виклик повертає Method not found. Портфель (LP, lending, HF) і далі читається через gRPC того ж вузла. Гаманець dapp-kit 1.x, rewards Navi і SDK бірж усе ще потребують JSON-RPC, тож підставляти їм адресу fullnode не можна.
- Список монет Suiet з GitHub і jsDelivr віддає 404, тож allowlist його більше не чекає. Лишаються зашиті монети, GeckoTerminal і Aftermath. Блок-лист guardians має таймаут 8 с і при збої дає порожню множину.

## 2.0.2

- Порожні LP більше не винесені в окремий блок «Без ліквідності». Вони стоять у загальному списку з позначкою Empty. Якщо позиція входить у каскад, вона лишається в цьому каскаді.

## 2.0.1

- Запуск не піднімає другий Vite або бота, якщо процес уже з цієї папки. Чужий процес на порту не зупиняється.
- Маршрути дашборда зведені в `sui-lp-tracker/api/routeContract.ts`. Advisor і analytics у dev викликають ті самі модулі `api/*.ts`, що й Vercel. Окремі плагіни лишились лише там, де спільного обробника ще немає. `localApiPlugin()` у dev-сервер не підключений, щоб один шлях не оброблявся двічі.
- Три сховища: `packages/bot/data/autopilot.db.json` пише лише бот; знімки, історія LP і візити лишаються в Supabase; Activity і графік лишаються в IndexedDB вкладки `localhost:5180`. Порожній `sui-lp-autopilot/data/autopilot.db.json` — не сховище, бот його не відкриває. SQL у `packages/db/migrations` не є базою бота в режимі MONITOR_ONLY.
- Фронт і бот більше не ділять конфліктні пакети. `postinstall` кладе React у `sui-lp-tracker/node_modules`, а `@mysten/sui` 2.31.2 — у `packages/bot/node_modules`. Трекер лишає `@mysten/sui` 2.36.0. Спільні залежності npm і далі піднімає в корінь.
- Бот слухає лише `127.0.0.1:5191`. Телефон відкриває `http://<ім'я>.ts.net:5180/`, а дашборд доходить до бота через проксі `/api/autopilot`.
- Коміт, який змінює версію, має містити секцію в цьому файлі. Перевірка — `.githooks/pre-commit`. Хук сам текст не дописує.

## 2.0.0

- Відновлено монорепозиторій: повний трекер з коміту `8547e52` і актуальні вихідні Autopilot. Версія в шапці, порт 5180, бот у MONITOR_ONLY.
