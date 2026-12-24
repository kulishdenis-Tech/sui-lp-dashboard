---
name: suilp-ui-check
description: Check the SuiLP dashboard in a real browser before committing. Use after any change to sui-lp-tracker UI, mobile layout, routes, dialogs, menus or shared code that the browser loads, and when asked to test buttons, pop-ups or screens.
---

# SuiLP browser check

Unit tests and the build do not open the page: a dev server that crashed on load once passed both.
Commands are in the `playwright-cli` skill. The pinned version is 0.1.27:
`npm install -g @playwright/cli@0.1.27`. Read a new version of the skill before replacing it.

## Run

1. Dev: `npm run dev -w sui-lp-tracker`, port 5180. Production: `npm run build`, then
   `npm run serve:prod`, port 4173. Check the one you changed; check both when shared code changed.
2. Phone first: `playwright-cli open --mobile <url>`, then desktop at 1440×900. The phone UI is separate
   code (`src/mobile`), so one does not cover the other.
3. Routes: `/`, `/lp/build`, `/lp/markets`, `/activity`, `/settings`, `/design-system`,
   `/lp/position/:positionId`.

## What to check

- Press every button, menu, tab and dialog on the changed screen, including close and Back.
- `playwright-cli console error` has no ReferenceError, TypeError from our code, or "render error".
- No sideways scroll: `eval "document.documentElement.scrollWidth - screen.width"` is 0.
  Do not compare with `innerWidth`: on a phone it grows together with the page and hides the overflow.
- Look at a screenshot. A snapshot does not show clipped text or uneven cards.
- Compare numbers with the same value on other screens.

## Limits

- View only: paste an address. Never connect a wallet, sign, or send a transaction in a check.
- Do not print full wallet addresses, and do not commit screenshots, snapshots or saved browser state.
- A cloud session may not reach Sui RPC, so positions stay empty. Say that live data was not checked.
- In a cloud container started as root, Chrome refuses to start. Point `launchOptions.executablePath` in a
  `--config` file at the container's own Chromium. Do not turn the browser sandbox off.
- Close the browser and the servers you started.
