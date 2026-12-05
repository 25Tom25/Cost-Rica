# Pura Vida Expenses

Shared expense tracker for a Costa Rica trip: two couples, **Lillesol** (Miri & Tom) and **Heima** (Janis & Cindy).
Every expense is split 50/50 between the couples; the app shows who owes whom.

Live: https://costarica-expenses.pages.dev/?t=<trip code>
(The trip code is in `supabase-setup.sql`. Without it the app shows "Invite link needed".)

## How it works

- **Frontend** (`public/`): plain HTML/CSS/JS, no build step, English UI, mobile first.
  - `app.js`: all logic (entry form, balance, sync, offline queue, warnings).
  - `sw.js`: service worker, keeps the app usable offline. Bump `CACHE` when files change.
  - `config.js`: Supabase URL and publishable key (browser-safe).
- **Backend**: Supabase (project `ywuytmudviznfjgpuuct`), accessed via the REST API (no SDK).
  - Every request sends the header `x-trip-code`; row-level security only lets requests with the right code through.
  - Tables: `expenses` (soft delete via `deleted`), `settings` (exchange rates, single row), `expense_backups`.
- **Offline**: new/edited entries go into a local queue (localStorage) and are uploaded one by one.
  A rejected entry is flagged and does not block the rest. Entries waiting > 3 h trigger a warning banner.
- **Currencies**: CRC, USD, EUR. Always converted to EUR at the *current* rate from `settings`, so changing a rate
  shifts all past amounts and the balance. (`rate_to_eur`/`amount_eur` are still stored per entry as a snapshot only.)

## Easter eggs

- New expense over €300 (or an edit pushing one over): the cat, "Remember, it's your dream!" (`cat.jpg`).
- First new food expense of the day (per phone): group photo, "Look at this hungry bunch!" (`hungry.jpg`). The cat wins if both apply.
- First open in January 2027 (or the app open at midnight): New Year fireworks, once per device.

## Database setup (already done)

Run once in Supabase SQL Editor:
1. `supabase-setup.sql`: tables, access rules.
2. `supabase-backup.sql`: backup table and pg_cron job (weekly on Sundays until 26 Dec 2026, daily from 27 Dec, 06:00 UTC).

Backups are only readable in the Supabase dashboard (Table Editor → `expense_backups`), not via the invite link.

## Deploy

Hosted on Cloudflare Pages, project `costarica-expenses`.
`./deploy.sh` bundles `public/` into `dist/_worker.js` (`build-worker.js`) and uploads it via the Cloudflare API.
It needs a Cloudflare API token with *Cloudflare Pages: Edit* (in a Claude cloud session it is injected by the network proxy;
elsewhere add `-H "Authorization: Bearer $CLOUDFLARE_API_TOKEN"` to the curl call).

The single-worker bundle is used because Pages' separate asset-upload step was blocked in the sandbox;
`npx wrangler pages deploy public --project-name=costarica-expenses` works as well where that is not an issue.

## Local testing

```
cd public && python3 -m http.server 8787
# open http://localhost:8787/?t=<trip code>
```
Note: local testing writes to the real Supabase database.
