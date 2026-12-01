# SUI LP Dashboard

Особистий read-only дашборд для DeFi в мережі Sui: LP-позиції (Cetus та інші), лендінг, баланси гаманців, net worth, зміни за 24h / 7d / 30d, Health Factor, невитребувані винагороди і журнал заробітку. Транзакції дашборд не підписує: усе лише читання.

Монорепозиторій:

| Частина | Що це |
| --- | --- |
| `sui-lp-tracker/` | Веб-застосунок (React + Vite, PWA) і сервер API: Overview, LP, Activity, Build, Markets, Multiply, advisor, алерти і ранковий brief |
| `sui-lp-autopilot/` | Бот Autopilot (режим `MONITOR_ONLY`), слухає `127.0.0.1:5191` |
| `android-widget/` | Віджет на домашній екран Android (Kotlin + Jetpack Glance): net worth, зміна за 24h, Min HF, LP in/out, unclaimed |
| `deploy/` | systemd-юніти й скрипт автооновлення для домашнього сервера |

## Як це працює в проді

- Сервер (Ubuntu, `/opt/sui-lp-dashboard`) тягне `origin/master` приблизно кожні 10 хвилин (`sui-lp-update.timer`), збирає і перезапускає сервіси. Деталі: [`deploy/README.md`](deploy/README.md).
- Окремий `worker` раз на ~90 с рахує знімок портфеля й пише кеші в `_local/`. Журнал заробітку, стани алертів і brief теж лежать там.
- Доступ з телефона і ноутбука через Tailscale: `http://<ім'я>.ts.net:4173/`. Порт бота 5191 назовні не публікується.
- Бекап `_local/` і даних сервера: restic щоночі, копія на Google Drive.
- Застосунок встановлюється як PWA. При відкритті він сам підтягує свіжі дані.
- Віджет бере короткий підсумок з `GET /api/widget` (за замовчуванням сума всіх гаманців, `?wallet=0x…` для одного). APK збирає GitHub Actions: артефакт `suilp-widget-apk` у workflow "Build Android widget".

## Локальний запуск

Потрібні Node.js 20+ і npm (на сервері Node 22). Нижче Windows-варіант; на Linux достатньо `npm install`, `npm run build:prod`, `npm run serve:prod`.

```bat
start-SUIdashboard.bat
```

Скрипт:

- працює від власної папки (`%~dp0`), шляхи з пробілами в лапках;
- ставить залежності, якщо немає `node_modules`;
- збирає `@autopilot/engine` → `cetus` → `db` → `bot`, якщо `dist` відсутній або старіший за source;
- збирає продакшн-білд трекера, якщо `sui-lp-tracker/dist` старіший за `src`;
- зупиняє dev Vite цієї папки, якщо він ще слухає 5180, і піднімає `serve:prod` на **4173**;
- піднімає бота з `AUTOPILOT_MODE=MONITOR_ONLY` і абсолютною `DATABASE_URL` на файл `sui-lp-autopilot/packages/bot/data/autopilot.db.json` (не на порожній stub у `sui-lp-autopilot/data/`);
- піднімає overview `worker` (кеш Home у `_local/overview-cache.json`), якщо його ще немає; `WORKER_ONCE` скидає;
- не стартує другий бот / другий worker і не чіпає чужий процес, якщо порт зайнятий іншою програмою;
- відкриває браузер після відповіді дашборда і бота.

Логи: `_local/logs/` (не комітяться).

Ручний еквівалент з кореня:

```bat
npm install
npm run build:autopilot
npm run build:prod
set AUTOPILOT_MODE=MONITOR_ONLY
set DATABASE_URL=file:%CD%\sui-lp-autopilot\packages\bot\data\autopilot.db.json
set PORT=4173
npm run serve:prod
```

`npm run dev` лишається для розробки з HMR на 5180. Для ноутбука і телефона достатньо bat: він слухає `0.0.0.0:4173`. Бот лишається на `127.0.0.1:5191`, дашборд ходить до нього через `/api/autopilot`. Хешовані `/assets/*` кешуються на рік, `index.html` — `no-cache`. Service worker (`public/sw.js`) кешує лише оболонку застосунку, /api/* не чіпає. Після `git pull`: `npm run build:prod` і знову bat.

Bat сам піднімає `npm run worker` (раз на ~90 с пише `_local/overview-cache.json`). `GET /api/overview?wallet=` читає лише цей файл. Адреси: `WORKER_ADDRESSES` або ключі з `_local/wallet-nicknames.json`. Вручну: `npm run worker`.

## Відновлення

База трекера — вкладений коміт `8547e52` (повний UI: Overview, Activity, Build, Markets, Multiply, pool quote). Поверх нього перенесені точкові виправлення v1.2.x: gRPC failover, Current cashflow, allowlist `?wallet=`, порожні LP, версія в шапці. Тонші копії екранів з v1.1/v1.2 не замінювали ці сторінки.

Autopilot зібраний з актуальних файлів на диску, не з git HEAD `70cf5f5`.

## Сховища

| Дані | Де | Хто пише |
| --- | --- | --- |
| Watching, правила, спроби | `sui-lp-autopilot/packages/bot/data/autopilot.db.json` | лише бот |
| Знімки портфеля, історія LP, візити | Supabase | cron / сервер |
| Activity і графік | IndexedDB браузера | лише вкладка на `localhost:4173` |

Порожній `sui-lp-autopilot/data/autopilot.db.json` — не сховище. Бот завершується, якщо `DATABASE_URL` вказує на нього. SQL у `packages/db/migrations` не є базою бота, поки один користувач і режим `MONITOR_ONLY`.

Фронт і бот не ділять конфліктні пакети. npm workspaces і далі піднімає спільні залежності в корінь, тож `postinstall` кладе копію React у `sui-lp-tracker/node_modules`, а `@mysten/sui` 2.31.2 — у `packages/bot/node_modules`. Трекер лишає власний `@mysten/sui` 2.36.0. Перевірка: `node scripts/check-dep-boundaries.mjs`.

Бот слухає `127.0.0.1:5191`. Телефон у Tailscale відкриває `http://<ім'я>.ts.net:4173/`. Дашборд ходить до бота лише через `/api/autopilot`. Порт 5191 у tailnet не публікується.

Маршрути зібрані в `sui-lp-tracker/api/routeContract.ts`. Dev і `serve:prod` вантажать ті самі модулі для advisor, знімків, історії LP і візитів. Prod — домашній сервер (`deploy/`).

`.env` лежить у `sui-lp-tracker/` і не комітиться. Шаблони без значень: `sui-lp-tracker/.env.example`, `sui-lp-autopilot/.env.example`.

Supabase не мігрується цим репозиторієм: схеми й дані в хмарі лишаються як є.

Зміна версії в кореневому `package.json` і в `sui-lp-tracker/package.json` має збігатися і мати секцію `## x.y.z` у `CHANGELOG.md`. Перевірка стоїть у `.githooks/pre-commit` і вмикається локальним `git config core.hooksPath .githooks`. Хук файл не дописує.

## Перевірки

```bat
npm run typecheck
npm test
npm run lint
npm run build:autopilot
npm run build
```
