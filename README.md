# Play+

Premium, multiplatform movie & TV discovery and streaming application inspired by Apple TV. Built with React, TypeScript, Hono, Supabase (PostgreSQL + Auth + RLS + Edge Functions), Capacitor (iOS & Android), and Tauri (macOS & Windows).

## Architecture

- **Frontend (`src/`)**: React 19 + TypeScript + React Router + TanStack Query + `hls.js`.
  - Apple TV-inspired monochrome interface (deep black `#000000`, charcoal surfaces, crisp white typography, silver accents; zero purple).
  - Desktop left navigation rail + floating search pill; iOS/mobile bottom tab bar with safe-area insets and persistent Continue Watching mini-bar.
  - Spanish (`es`) and English (`en`) UI localization.
- **API (`supabase/functions/_shared/app.ts`)**: Portable Hono API running identically on:
  - **Supabase Edge Functions** (`supabase/functions/api/index.ts`, Deno 2)
  - **Local Node Dev Server** (`server/dev.ts`)
- **Catalog Source (`supabase/functions/_shared/filmpire.ts`)**: Independent Filmpire integration adapter with hash-based catalog sync (`sync.ts`), two-tier caching (`cache.ts`), and optional supplementary TMDB enrichment (`tmdb.ts`) for regional watch availability, localized metadata, and exact-year filtering.
- **Database (`supabase/migrations/20261129000001_init.sql`)**: PostgreSQL schema with Row Level Security (RLS) for `profiles`, `library_items`, `collections`, `collection_items`, and `watch_progress` (+ `continue_watching` view), plus server-managed `catalog_titles`, `catalog_lists`, `api_cache`, and `playback_sources`.

## Quick Start (Local Development)

```bash
pnpm install
cp .env.example .env.local
pnpm dev
```

This starts the local Node API server on `http://localhost:8787/api` and Vite on `http://localhost:5173`.

### With Local Supabase Stack

```bash
npx supabase start
npx supabase status   # copy API URL & anon key into .env.local
```

## Required & Optional Credentials

| Variable | Scope | Required | Purpose |
| --- | --- | --- | --- |
| `VITE_SUPABASE_URL` | Client | For cloud auth/sync | Supabase project URL (falls back to local storage if unset) |
| `VITE_SUPABASE_ANON_KEY` | Client | For cloud auth/sync | Supabase anon/publishable key |
| `TMDB_API_KEY` or `TMDB_READ_ACCESS_TOKEN` | Server-only | Optional | Regional Watch Availability, localized metadata, exact-year filter |
| `SYNC_SECRET` | Server-only | For `POST /api/sync` | Protects catalog synchronization endpoint |

## Multiplatform Builds

- **Web**: `pnpm build` (outputs `dist/`)
- **iOS (Capacitor)**: `pnpm cap:sync && npx cap open ios` (requires macOS + Xcode + Apple Developer signing)
- **Android (Capacitor)**: `pnpm cap:sync && npx cap open android` (requires Android Studio / SDK)
- **macOS / Windows (Tauri)**: `npx tauri build` (requires Rust + platform toolchain on target OS)

## Verification

```bash
pnpm build
pnpm lint
pnpm test
```