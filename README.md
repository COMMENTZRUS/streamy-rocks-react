# Streamy Web (Next.js full-stack)

Standalone web product complementary to `streamy-os` (Android TV), with creator channels, uploads, ad events, and 20% revenue split accounting.

## Architecture

- Framework: Next.js App Router
- Auth: Privy-ready + demo fallback session bootstrap
- Data: Postgres support via `DATABASE_URL`, with in-memory fallback for local boot
- Contracts shared from streamy-os: playback event + thread reference schemas
- Ad provider: Panorama adapter (`lib/ads/panorama.js`)

## Key routes

- Marketing: `/`
- Preorder: `/preorder`
- Login: `/login`
- Dashboard: `/dashboard`, `/dashboard/videos`, `/dashboard/revenue`
- Public channels: `/c/[slug]`
- Watch page: `/watch/[videoId]`
- Admin controls: `/admin` (allow-listed Privy IDs only)
- Legal placeholders: `/privacy`, `/terms`

## API endpoints

- `POST /api/auth/session`
- `POST /api/preorder`
- `POST /api/uploads/sign`
- `POST /api/videos`
- `POST /api/channel-items` (save/like to my channel)
- `POST /api/ad-events`
- `POST /api/revenue/settle`
- `POST /api/revenue/reconcile`
- `POST /api/payouts`
- `POST /api/admin/channel-status`
- `POST /api/reports` (UGC reports; rate limited)
- `POST /api/ads/request-slot` (Panorama slot request)
- `GET /api/health`

## Environment

Recommended:

- `NEXT_PUBLIC_PRIVY_APP_ID` (optional for real Privy login)
- `PRIVY_APP_SECRET` (required for server-side Privy token verification)
- `SESSION_SECRET` (required in production)
- `DATABASE_URL` (optional; in-memory fallback used if absent)
- `BLOB_READ_WRITE_TOKEN` (optional; enables real Vercel Blob signed uploads)
- `REQUIRE_PRIVY_SERVER_VERIFICATION=true` (recommended in production)
- `PANORAMA_API_BASE_URL` (optional; enables live Panorama API calls)
- `PANORAMA_API_KEY` (optional; auth token for live Panorama API)
- `STREAMY_ADMIN_PRIVY_USER_IDS` (comma-separated Privy user IDs; **required** to unlock `/admin` and admin APIs)
- `STREAMY_MAX_UPLOAD_MB` (optional; default 500; caps signed Blob client uploads)

## Creator channel behavior

Each user has one primary channel. Channel feed uses `channel_items` and includes:

- `owned_upload`: videos uploaded by the user
- `saved_reference`: videos saved from other channels
- `liked_reference`: videos liked from other channels

This preserves source attribution while allowing "upload/save/like adds to my channel" behavior.

## Production readiness checklist

- Set all required env vars and confirm `GET /api/health` returns no warnings.
- Enable strict Privy verification (`REQUIRE_PRIVY_SERVER_VERIFICATION=true`) with `PRIVY_APP_SECRET`.
- Configure `DATABASE_URL` for shared backend and user base across web + Android TV clients.
- Configure `BLOB_READ_WRITE_TOKEN` for real signed uploads (dashboard uses signed client upload + `blob_url` playback).
- Route Panorama network credentials via `PANORAMA_API_BASE_URL` + `PANORAMA_API_KEY`.
- Set `STREAMY_ADMIN_PRIVY_USER_IDS` for moderation; replace `/privacy` and `/terms` placeholders with counsel-approved pages.
- Prefer durable rate limiting (e.g. Upstash) for high traffic; in-process limits are a baseline only.

## streamy-os contract sync

```bash
npm run contracts:sync
```

Optional override:

```bash
STREAMY_OS_CONTRACTS_DIR=/absolute/path/to/streamy-os/contracts npm run contracts:sync
```

## CI & smoke tests

GitHub Actions (`.github/workflows/ci.yml`) runs **lint**, **build**, and optional **`npm run smoke`**.

1. Add **`SMOKE_BASE_URL`** in repo Action secrets (production or stable preview URL).
2. If unset, smoke **skips** so PR CI passes without a deployed target.
3. Local: `npm run smoke -- http://127.0.0.1:3000` with `npm start` in another terminal.

Scheduled checks: `.github/workflows/smoke-scheduled.yml` (uses the same secret).

## Development

```bash
npm install
npm run dev
```

## Deploy

```bash
vercel
vercel --prod
```
