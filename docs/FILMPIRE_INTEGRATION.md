# Filmpire Integration Architecture

Play+ uses [Filmpire](https://www.filmpire.cc/) as its primary catalog and metadata source via a modular server-side adapter (`supabase/functions/_shared/filmpire.ts`).

## What Filmpire Exposes Publicly

Inspection of `https://www.filmpire.cc` shows an Astro-rendered site with the following public interfaces:

1. **Server-rendered catalog pages (`/`, `/movies`, `/series`)**
   - Every title card carries a `data-media` JSON attribute with TMDB-compatible fields (`id`, `title`/`name`, `overview`, `poster_path`, `backdrop_path`, `release_date`/`first_air_date`, `vote_average`, `genre_ids`, `media_type`).
   - Listing pages accept query parameters:
     - `g`: `popular`, `top_rated`, or numeric genre ID
     - `y`: era range (`before-1990`, `1990-1999`, `2000-2009`, `2010-2019`, `2020-present`)
     - `l`: two-letter original language code (`en`, `es`, `fr`, `de`, `it`, `ja`, `ko`, `zh`, `hi`, `ru`)
     - `provider`: `netflix`, `disney`, `hbomax`, `amazon`, `appletv`, `hulu`, `paramount`
     - `p`: page number
2. **Public JSON endpoints**
   - `GET /api/media/movie/{id}` and `GET /api/media/series/{id}` — full title details, cast, crew, trailers/videos, collection/franchise parts, similar titles, and initial season for series.
   - `GET /api/series/{id}/season/{seasonNumber}` — full episode list with stills, runtimes, and ratings.
   - `GET /api/search?q={query}&mode=title|keyword&page={page}` — title and keyword/theme search.

## Catalog Synchronization (`sync.ts`)

- `POST /api/sync` (protected by `x-sync-secret`) pulls Filmpire's home lanes and top listing pages, computes a SHA-256 content fingerprint per title, and upserts into `catalog_titles` and `catalog_lists` in PostgreSQL.
- New titles (`first_seen_at`) and updated titles are automatically tracked without duplicating records.
- When `catalog_lists` is fresh, `GET /api/home` serves directly from PostgreSQL (`source: "catalog-db"`); otherwise it falls back to `filmpire-live` with two-tier caching (`api_cache` + in-memory LRU).

## Playback Policy & Modularity

Filmpire's `/watch/index.html` page frames third-party embed hosts (`emboser.com`, `vidcore.net`, `vidapi.xyz`) that are not rights holders and do not provide authorized streaming agreements.

Play+ **intentionally does not** wrap or proxy those third-party embed hosts:

- Full-feature playback is resolved through `supabase/functions/_shared/playback.ts` (`PlaybackProvider` interface).
- Out of the box, `licensedLibraryProvider` reads active, region-eligible streams from the `playback_sources` table (owned uploads, licensed partner CDNs, or Creative Commons open movies seeded in `supabase/seed.sql` for development).
- When no authorized stream exists for a title, Play+ presents the official YouTube/Vimeo trailer inside the integrated player modal and shows regional watch availability (when `TMDB_API_KEY` is configured on the server).
