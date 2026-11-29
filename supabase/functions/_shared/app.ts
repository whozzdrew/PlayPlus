/**
 * Play+ catalog API (Hono). Runs unchanged on Supabase Edge Functions (Deno)
 * and on Node for local development / tests.
 */
import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { cache, TTL } from './cache.ts';
import { adminDb, dbPersistentCache } from './db.ts';
import { config } from './env.ts';
import * as filmpire from './filmpire.ts';
import { FILTERS } from './filters.ts';
import { NotFoundError, UpstreamError, ValidationError } from './http.ts';
import {
  ALL_ADAPTERS,
  licensedLibraryProvider,
  PROVIDER_REGISTRY,
  resolvePlaybackDetailed,
  testProviderConnectivity,
  type PlaybackProvider,
} from './playback.ts';
import { readNewArrivals, readSyncedLists, runCatalogSync } from './sync.ts';
import * as tmdb from './tmdb.ts';
import type { ApiConfig, AudioLanguageCode, BrowseQuery, FeedRow, HomeFeed, MediaSummary, MediaType, SearchMode } from './types.ts';

export const API_VERSION = '0.1.0';

const db = adminDb();
if (db) cache.setPersistent(dbPersistentCache(db));

function parseType(v: string | undefined): MediaType {
  if (v === 'movie' || v === 'movies') return 'movie';
  if (v === 'tv' || v === 'series') return 'tv';
  throw new ValidationError('type must be "movie" or "tv"');
}

function parseId(v: string | undefined): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0 || n > 99_999_999) throw new ValidationError('Invalid id');
  return n;
}

function parsePage(v: string | undefined): number {
  if (!v) return 1;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 500) throw new ValidationError('page must be 1-500');
  return n;
}

function parseRegion(v: string | undefined): string {
  const r = (v ?? 'US').toUpperCase();
  if (!/^[A-Z]{2}$/.test(r)) throw new ValidationError('Invalid region');
  return r;
}

function parseLang(v: string | undefined): 'es' | 'en' {
  return v === 'en' ? 'en' : 'es';
}

function cacheHeaders(c: Context, seconds: number) {
  c.header('Cache-Control', `public, max-age=${Math.min(seconds, 600)}, s-maxage=${seconds}, stale-while-revalidate=${seconds}`);
}

function playbackProviders(): PlaybackProvider[] {
  const list: PlaybackProvider[] = [];
  if (db) list.push(licensedLibraryProvider(db));
  list.push(...ALL_ADAPTERS);
  return list;
}

function pickFeatured(rows: FeedRow[], hero: MediaSummary[]): MediaSummary[] {
  const out: MediaSummary[] = [];
  const seen = new Set<string>();
  const push = (m: MediaSummary) => {
    const k = `${m.type}:${m.id}`;
    if (seen.has(k) || !m.backdropPath || !m.overview) return;
    seen.add(k);
    out.push(m);
  };
  // Prefer already-released titles with a rating for the hero carousel.
  hero.filter((m) => m.rating).forEach(push);
  const tm = rows.find((r) => r.key === 'trending_movies')?.items ?? [];
  const tt = rows.find((r) => r.key === 'trending_tv')?.items ?? [];
  for (let i = 0; i < Math.max(tm.length, tt.length) && out.length < 8; i++) {
    if (tm[i]?.rating) push(tm[i]);
    if (tt[i]?.rating && out.length < 8) push(tt[i]);
  }
  return out.slice(0, 8);
}

const ROW_ORDER = ['trending_movies', 'trending_tv', 'new_arrivals', 'popular_movies', 'popular_tv', 'top_rated_movies', 'top_rated_tv'];

async function buildHome(): Promise<HomeFeed> {
  if (db) {
    const synced = await readSyncedLists(db).catch(() => null);
    if (synced && synced.lists.get('trending_movies')?.length) {
      const rows: FeedRow[] = [];
      for (const key of ROW_ORDER) {
        if (key === 'new_arrivals') continue;
        const items = synced.lists.get(key);
        if (items?.length) rows.push({ key, type: key.endsWith('_tv') ? 'tv' : 'movie', items });
      }
      const arrivals = await readNewArrivals(db).catch(() => []);
      if (arrivals.length >= 4) rows.splice(2, 0, { key: 'new_arrivals', type: 'mixed', items: arrivals });
      return { featured: pickFeatured(rows, synced.lists.get('hero') ?? []), rows, source: 'catalog-db', syncedAt: synced.syncedAt };
    }
  }
  const home = await filmpire.fetchHome();
  const rows = ROW_ORDER.map((k) => home.rows.find((r) => r.key === k)).filter((r): r is FeedRow => Boolean(r));
  if (!rows.length) throw new UpstreamError('filmpire', 502, 'Filmpire home page structure not recognized');
  return { featured: pickFeatured(rows, home.hero), rows, source: 'filmpire-live', syncedAt: null };
}

export function createApp() {
  const api = new Hono();

  api.use('*', cors({ origin: '*', allowMethods: ['GET', 'POST', 'OPTIONS'], allowHeaders: ['Content-Type', 'Authorization', 'x-sync-secret', 'apikey', 'x-client-info'] }));

  api.onError((err, c) => {
    if (err instanceof ValidationError) return c.json({ error: { code: 'invalid_request', message: err.message } }, 400);
    if (err instanceof NotFoundError) return c.json({ error: { code: 'not_found', message: err.message } }, 404);
    if (err instanceof UpstreamError) {
      console.error(`[upstream] ${err.upstream}: ${err.message}`);
      return c.json({ error: { code: 'upstream_unavailable', message: `${err.upstream} is temporarily unavailable` } }, 502);
    }
    console.error('[api] unhandled', err);
    return c.json({ error: { code: 'internal', message: 'Unexpected server error' } }, 500);
  });

  api.notFound((c) => c.json({ error: { code: 'not_found', message: 'Route not found' } }, 404));

  api.get('/health', (c) => c.json({ ok: true, version: API_VERSION }));

  api.get('/config', (c) => {
    const body: ApiConfig = {
      version: API_VERSION,
      capabilities: {
        catalog: 'filmpire',
        tmdb: config.hasTmdb,
        exactYearFilter: config.hasTmdb,
        watchAvailability: config.hasTmdb,
        localizedMetadata: config.hasTmdb,
        catalogDb: Boolean(db),
        playback: playbackProviders().map((p) => p.id),
      },
      filters: FILTERS,
    };
    cacheHeaders(c, 300);
    return c.json(body);
  });

  api.get('/home', async (c) => {
    const feed = await cache.wrap('home:v1', TTL.home, buildHome);
    cacheHeaders(c, TTL.home);
    return c.json(feed);
  });

  api.get('/browse', async (c) => {
    const q = c.req.query();
    const type = parseType(q.type);
    const page = parsePage(q.page);
    const sort = q.sort === 'top_rated' ? 'top_rated' : 'popular';
    const genre = q.genre && /^\d+$/.test(q.genre) ? q.genre : undefined;
    const language = q.language || undefined;
    if (q.year) {
      const year = Number(q.year);
      if (!Number.isInteger(year) || year < 1900 || year > 2100) throw new ValidationError('Invalid year');
      if (!config.hasTmdb) throw new ValidationError('Exact year filtering requires TMDB to be configured; use "years" ranges');
      const key = `browse:tmdb:${type}:${year}:${genre}:${sort}:${language}:${page}`;
      const res = await cache.wrap(key, TTL.browse, () => tmdb.discoverByYear(type, year, { genre, sort, language, page }));
      cacheHeaders(c, TTL.browse);
      return c.json(res);
    }
    const query: BrowseQuery = { type, sort, genre, years: q.years || undefined, language, provider: q.provider || undefined, page };
    const path = filmpire.buildListingPath(query); // validates
    const res = await cache.wrap(`browse:${path}`, TTL.browse, () => filmpire.browse(query));
    cacheHeaders(c, TTL.browse);
    return c.json(res);
  });

  api.get('/search', async (c) => {
    const q = (c.req.query('q') ?? '').trim();
    if (q.length < 1) throw new ValidationError('Query must be at least 1 character');
    if (q.length > 200) throw new ValidationError('Query too long');
    const mode: SearchMode = c.req.query('mode') === 'keyword' ? 'keyword' : 'title';
    const page = parsePage(c.req.query('page'));

    // Support direct TMDB numeric ID lookup
    if (/^\d{1,8}$/.test(q) && page === 1) {
      const numId = Number(q);
      const [movieRes, tvRes] = await Promise.allSettled([
        filmpire.fetchDetail('movie', numId),
        filmpire.fetchDetail('tv', numId),
      ]);
      const direct: MediaSummary[] = [];
      for (const r of [movieRes, tvRes]) {
        if (r.status === 'fulfilled' && r.value) {
          direct.push({
            id: r.value.id,
            type: r.value.type,
            title: r.value.title,
            overview: r.value.overview,
            posterPath: r.value.posterPath,
            backdropPath: r.value.backdropPath,
            releaseDate: r.value.releaseDate,
            year: r.value.year,
            rating: r.value.rating,
            voteCount: r.value.voteCount,
            genreIds: r.value.genres.map((g) => g.id),
          });
        }
      }
      if (direct.length > 0) {
        return c.json({ page: 1, totalPages: 1, totalResults: direct.length, hasMore: false, results: direct });
      }
    }

    const res = await cache.wrap(`search:${mode}:${page}:${q.toLowerCase()}`, TTL.search, () => filmpire.search(q, mode, page));
    cacheHeaders(c, TTL.search);
    return c.json(res);
  });

  api.get('/admin/status', async (c) => {
    const baseProviders = [
      { id: 'bingeapi', name: 'BingeAPI', url: 'https://bingeapi.st', docs: 'https://bingeapi.com/docs/', catalogListingApi: false },
      { id: 'embed-api-stream', name: 'Embed API Stream', url: 'https://watch.embed-api.stream', docs: 'https://watch.embed-api.stream/', catalogListingApi: false },
    ];
    if (!db) {
      return c.json({
        catalogDb: false,
        totals: { total: 0, movies: 0, series: 0, sources: 0 },
        lastSync: null,
        providers: baseProviders,
      });
    }
    const [totalRes, moviesRes, tvRes, sourcesRes, syncRes] = await Promise.all([
      db.from('media_items').select('*', { count: 'exact', head: true }),
      db.from('media_items').select('*', { count: 'exact', head: true }).eq('media_type', 'movie'),
      db.from('media_items').select('*', { count: 'exact', head: true }).eq('media_type', 'tv'),
      db.from('playback_sources').select('*', { count: 'exact', head: true }),
      db.from('catalog_sync_runs').select('*').order('started_at', { ascending: false }).limit(5),
    ]);
    return c.json({
      catalogDb: true,
      totals: {
        total: totalRes.count ?? 0,
        movies: moviesRes.count ?? 0,
        series: tvRes.count ?? 0,
        sources: sourcesRes.count ?? 0,
      },
      lastSync: syncRes.data?.[0] ?? null,
      recentSyncs: syncRes.data ?? [],
      providers: PROVIDER_REGISTRY,
    });
  });

  api.get('/providers', (c) => c.json({ providers: PROVIDER_REGISTRY }));

  api.post('/providers/:id/test', async (c) => {
    const providerId = c.req.param('id');
    const result = await testProviderConnectivity(providerId);
    return c.json(result, result.status === 403 ? 403 : result.status === 404 ? 404 : 200);
  });

  api.post('/providers/:id/toggle', async (c) => {
    const providerId = c.req.param('id');
    const desc = PROVIDER_REGISTRY.find((p) => p.id === providerId);
    if (!desc) throw new NotFoundError('Provider not found');
    if (desc.authorizationStatus !== 'verified') {
      return c.json({ error: { code: 'unauthorized_provider', message: 'Cannot enable unverified provider' } }, 403);
    }
    desc.enabled = !desc.enabled;
    cache.clear();
    return c.json({ provider: desc });
  });

  api.post('/providers/:id/priority', async (c) => {
    const providerId = c.req.param('id');
    const delta = Number(c.req.query('delta') ?? 10);
    const desc = PROVIDER_REGISTRY.find((p) => p.id === providerId);
    if (!desc) throw new NotFoundError('Provider not found');
    desc.priority = Math.max(0, Math.min(200, desc.priority + (Number.isFinite(delta) ? delta : 0)));
    cache.clear();
    return c.json({ provider: desc });
  });

  api.get('/title/:type/:id', async (c) => {
    const type = parseType(c.req.param('type'));
    const id = parseId(c.req.param('id'));
    const lang = parseLang(c.req.query('lang'));
    let detail = await cache.wrap(`detail:${type}:${id}`, TTL.detail, () => filmpire.fetchDetail(type, id));
    if (lang !== 'en' && config.hasTmdb) {
      detail = await cache
        .wrap(`detail-l10n:${lang}:${type}:${id}`, TTL.detail, () => tmdb.localizeDetail(detail, 'es-ES'))
        .catch(() => detail);
    }
    cacheHeaders(c, TTL.detail);
    return c.json(detail);
  });

  api.get('/title/:type/:id/season/:season', async (c) => {
    const type = parseType(c.req.param('type'));
    if (type !== 'tv') throw new ValidationError('Seasons are only available for series');
    const id = parseId(c.req.param('id'));
    const season = Number(c.req.param('season'));
    if (!Number.isInteger(season) || season < 0 || season > 500) throw new ValidationError('Invalid season');
    const res = await cache.wrap(`season:${id}:${season}`, TTL.season, () => filmpire.fetchSeason(id, season));
    cacheHeaders(c, TTL.season);
    return c.json(res);
  });

  api.get('/title/:type/:id/availability', async (c) => {
    const type = parseType(c.req.param('type'));
    const id = parseId(c.req.param('id'));
    const region = parseRegion(c.req.query('region'));
    if (!config.hasTmdb) {
      return c.json({ error: { code: 'not_configured', message: 'Regional availability requires TMDB_API_KEY on the server' } }, 501);
    }
    const res = await cache.wrap(`avail:${type}:${id}:${region}`, TTL.providers, () => tmdb.watchAvailability(type, id, region));
    cacheHeaders(c, TTL.providers);
    return c.json(res);
  });

  api.get('/title/:type/:id/playback', async (c) => {
    const type = parseType(c.req.param('type'));
    const id = parseId(c.req.param('id'));
    const region = parseRegion(c.req.query('region'));
    const season = type === 'tv' ? Number(c.req.query('season') ?? 1) : 0;
    const episode = type === 'tv' ? Number(c.req.query('episode') ?? 1) : 0;
    if (!Number.isInteger(season) || !Number.isInteger(episode) || season < 0 || episode < 0) throw new ValidationError('Invalid episode');

    const preferredAudio = (c.req.query('preferred_audio') as AudioLanguageCode | undefined) ?? 'es-419';
    const secondaryAudio = (c.req.query('secondary_audio') as AudioLanguageCode | undefined) ?? 'es-ES';
    const thirdAudio = (c.req.query('third_audio') as AudioLanguageCode | undefined) ?? 'en';
    const preferredSubtitles = c.req.query('preferred_subtitles') ?? 'es';
    const preferredQuality = c.req.query('preferred_quality') ?? 'auto';
    const preferredProvider = c.req.query('preferred_provider') ?? 'auto';

    const detail = await cache.wrap(`detail:${type}:${id}`, TTL.detail, () => filmpire.fetchDetail(type, id)).catch(() => null);
    const trailer = detail?.videos.find((v) => v.site === 'YouTube' && (v.type === 'Trailer' || v.type === 'Teaser')) ?? detail?.videos[0] ?? null;
    const cacheKey = `play:${type}:${id}:${season}:${episode}:${region}:${preferredAudio}:${preferredSubtitles}:${preferredProvider}`;
    const body = await cache.wrap(cacheKey, TTL.playback, () =>
      resolvePlaybackDetailed(
        playbackProviders(),
        {
          type,
          id,
          imdbId: detail?.imdbId ?? null,
          season,
          episode,
          region,
          preferences: {
            preferredAudio,
            secondaryAudio,
            thirdAudio,
            preferredSubtitles,
            preferredQuality,
            preferredProvider,
          },
        },
        trailer,
      ),
    );
    c.header('Cache-Control', 'private, max-age=60');
    return c.json(body);
  });

  api.get('/epg/:country', async (c) => {
    const raw = (c.req.param('country') ?? 'us').toLowerCase();
    const code = /^[a-z]{2,3}$/.test(raw) ? (raw === 'int' ? 'us' : raw) : 'us';
    const xml = await cache.wrap(`epg:${code}`, 1800, async () => {
      const res = await fetch(`https://iptv-epg.org/files/epg-${encodeURIComponent(code)}.xml`, {
        headers: { 'User-Agent': 'PlayPlus/1.0' },
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) return '';
      return await res.text();
    });
    cacheHeaders(c, 1800);
    return c.body(xml, 200, { 'Content-Type': 'application/xml; charset=utf-8' });
  });

  api.get('/catalog/new', async (c) => {
    if (!db) return c.json({ results: [] });
    const items = await cache.wrap('catalog:new', TTL.home, () => readNewArrivals(db));
    cacheHeaders(c, TTL.home);
    return c.json({ results: items });
  });

  api.post('/sync', async (c) => {
    const secret = config.syncSecret;
    if (!secret || c.req.header('x-sync-secret') !== secret) {
      return c.json({ error: { code: 'unauthorized', message: 'Invalid sync secret' } }, 401);
    }
    if (!db) return c.json({ error: { code: 'not_configured', message: 'Database not configured' } }, 501);
    const pages = Math.min(Math.max(Number(c.req.query('pages') ?? 2) || 2, 1), 5);
    const result = await runCatalogSync(db, pages);
    cache.clear();
    return c.json(result);
  });

  const app = new Hono();
  // Supabase routes /functions/v1/api/* to the function with the path "/api/*".
  app.route('/api', api);
  return app;
}
