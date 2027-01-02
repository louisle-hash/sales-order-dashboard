# American Star – Sales & Supply Chain app

Everything needed to build and run the app lives in this repository. Business data
(sales, inventory, purchase orders, suppliers, plans) lives only in Supabase and is
read at runtime after sign-in; never commit data files here.

## Layout

| Path | What it is |
|---|---|
| `index.html` | The current Sales & Supply Chain app (built bundle; its source is not in this repo yet). Served by GitHub Pages. A small script at the end adds a menu link to the new supply module. |
| `supply/` | **Hoạch định cung ứng** module: plain HTML/CSS/JS, no build step. Reads Supabase with the same sign-in session as `index.html`. |
| `packages/mrp-engine/` | Forecast & MRP engine (pure TypeScript) + tests + DB contract. |
| `supabase/migrations/` | Database schema, in order. `20261220…` files are the supply-planning v2 tables (see `supabase/supply-planning-v2.md`). |
| `supabase/functions/` | Edge Functions: `admin-users`, `sales-analyst`, `mrp-run` (runs the engine with the caller's JWT). |
| `supabase/checks/`, `supabase/tests/`, `supabase/seed/` | Read-only pre-checks, smoke test, settings seed (no business data). |
| `design/` | Design sources: the supply-planning screen preview (`design/supply-preview/index.src.html`; sample data not included). |

## Design tokens (match the existing app)

Sidebar navy `#102a43`, 244 px · blue `#163e6c` / `#2f6da1` · amber `#d97706` · line `#d8e0e8` ·
muted `#627d98` · font Segoe UI. Chart palette `#163e6c, #2f6da1, #d97706, #5f7f9b, #8da4b8, #b1c0cc, #139c8c, #7c5aa6`.
Screens are a hero (eyebrow, title, description, KPI row) followed by panels. Tokens live in `supply/styles.css`.

## Run locally

```bash
python3 -m http.server 8000      # then open http://localhost:8000/ and /supply/
cd packages/mrp-engine && npm install && npm run typecheck && npm test
```

Sign in with an internal account (username or full email). The session is shared by
`index.html` and `supply/` because both use the same browser storage key.

## Supabase

Project **American Star Sales Supply Chain** (`qkomdvikqfptfdhbedny`). Only the publishable
key appears in the front end; RLS protects every table.

1. Pre-check (read only): `supabase/checks/kiem-tra-truoc-khi-migrate.sql`.
2. Apply migrations: `supabase db push --project-ref qkomdvikqfptfdhbedny`.
3. Fill planning master data once: `select public.sync_planning_master_from_imports();`
   then `supabase/seed/seed-havas.sql` (lead time settings).
4. Deploy the MRP function: `supabase functions deploy mrp-run --project-ref qkomdvikqfptfdhbedny`.

Until step 2 is done the supply module shows how current each data source is and a clear
"not installed yet" state; it never shows sample numbers.

The AI analyst (`sales-analyst`) setup: set `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`,
`CLOUDFLARE_AI_MODEL` as Supabase Edge Function secrets, then
`supabase functions deploy sales-analyst --no-verify-jwt --project-ref qkomdvikqfptfdhbedny`.
Never put a provider token or service-role key in the repository or browser.

## Deploy

GitHub Pages: Settings → Pages → Deploy from branch `main`, folder `/ (root)`.
The supply module is then at `/<repo>/supply/`.
