/**
 * Native (Capacitor iOS/Android) direct Filmpire fallback.
 *
 * Used automatically when the Supabase Edge Function has not been deployed yet
 * (404 / unreachable). Uses `CapacitorHttp.get` so requests execute natively in
 * Swift/Kotlin without WKWebView CORS restrictions.
 */
import { CapacitorHttp } from '@capacitor/core';
import {
  buildListingPath,
  parseHome,
  parseListing,
} from '@shared/filmpire';
import { FILTERS } from '@shared/filters';
import { normalizeDetail, normalizeSeason, normalizeSummary, type RawMedia, type RawSeason } from '@shared/normalize';
import { bingeAndEmbedApiProvider } from '@shared/playback';
import type {
  ApiConfig,
  BrowseQuery,
  FeedRow,
  HomeFeed,
  MediaDetail,
  MediaSummary,
  MediaType,
  Paged,
  PlaybackResponse,
  SearchMode,
  SeasonDetail,
} from '@shared/types';

const BASE = 'https://www.filmpire.cc';
const ROW_ORDER = ['trending_movies', 'trending_tv', 'popular_movies', 'popular_tv', 'top_rated_movies', 'top_rated_tv'];

interface TauriInternals {
  invoke?: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
}

function getTauriInvoke() {
  return (window as unknown as { __TAURI_INTERNALS__?: TauriInternals }).__TAURI_INTERNALS__?.invoke;
}

async function nativeGetText(path: string): Promise<string> {
  const tauriInvoke = getTauriInvoke();
  if (tauriInvoke) {
    return await tauriInvoke<string>('filmpire_fetch', {
      path,
      accept: 'text/html,application/xhtml+xml',
    });
  }
  const res = await CapacitorHttp.get({
    url: `${BASE}${path}`,
    headers: {
      Accept: 'text/html,application/xhtml+xml',
      'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
    },
  });
  if (res.status < 200 || res.status >= 300) throw new Error(`Filmpire HTTP ${res.status}`);
  return typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
}

async function nativeGetJson<T>(path: string): Promise<T> {
  const tauriInvoke = getTauriInvoke();
  if (tauriInvoke) {
    const text = await tauriInvoke<string>('filmpire_fetch', {
      path,
      accept: 'application/json',
    });
    return JSON.parse(text) as T;
  }
  const res = await CapacitorHttp.get({
    url: `${BASE}${path}`,
    headers: {
      Accept: 'application/json',
      'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
    },
  });
  if (res.status < 200 || res.status >= 300) throw new Error(`Filmpire HTTP ${res.status}`);
  return (typeof res.data === 'string' ? JSON.parse(res.data) : res.data) as T;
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
  hero.filter((m) => m.rating).forEach(push);
  const tm = rows.find((r) => r.key === 'trending_movies')?.items ?? [];
  const tt = rows.find((r) => r.key === 'trending_tv')?.items ?? [];
  for (let i = 0; i < Math.max(tm.length, tt.length) && out.length < 8; i++) {
    if (tm[i]?.rating) push(tm[i]);
    if (tt[i]?.rating && out.length < 8) push(tt[i]);
  }
  return out.slice(0, 8);
}

export const directFilmpire = {
  config(): ApiConfig {
    return {
      version: '0.1.0-native',
      capabilities: {
        catalog: 'filmpire',
        tmdb: false,
        exactYearFilter: false,
        watchAvailability: false,
        localizedMetadata: false,
        catalogDb: false,
        playback: ['filmpire-hosts'],
      },
      filters: FILTERS,
    };
  },

  async home(): Promise<HomeFeed> {
    const html = await nativeGetText('/');
    const parsed = parseHome(html);
    const rows = ROW_ORDER.map((k) => parsed.rows.find((r) => r.key === k)).filter((r): r is FeedRow => Boolean(r));

    // Automatically detect new movies/series added by Filmpire since last check
    try {
      const allItems = rows.flatMap((r) => r.items);
      const rawKnown = localStorage.getItem('playplus:known_catalog_ids');
      const known = new Set<string>(rawKnown ? (JSON.parse(rawKnown) as string[]) : []);
      const fresh: MediaSummary[] = [];
      const seenFresh = new Set<string>();
      for (const item of allItems) {
        const key = `${item.type}:${item.id}`;
        if (known.size > 0 && !known.has(key) && !seenFresh.has(key)) {
          seenFresh.add(key);
          fresh.push(item);
        }
        known.add(key);
      }
      localStorage.setItem('playplus:known_catalog_ids', JSON.stringify([...known].slice(-500)));
      if (fresh.length > 0) {
        rows.splice(2, 0, { key: 'new_arrivals', type: 'mixed', items: fresh });
      }
    } catch {
      // ignore storage errors
    }

    return {
      featured: pickFeatured(rows, parsed.hero),
      rows,
      source: 'filmpire-live',
      syncedAt: new Date().toISOString(),
    };
  },

  async browse(q: BrowseQuery): Promise<Paged<MediaSummary>> {
    const path = buildListingPath(q);
    const html = await nativeGetText(path);
    return parseListing(html, q.type, q.page ?? 1);
  },

  async search(q: string, mode: SearchMode = 'title', page = 1): Promise<Paged<MediaSummary>> {
    const p = new URLSearchParams({ q, mode, page: String(page) });
    const raw = await nativeGetJson<{ page: number; total_pages: number; results: RawMedia[] }>(`/api/search?${p}`);
    const totalPages = Math.min(raw.total_pages ?? 1, 500);
    const results = (raw.results ?? [])
      .filter((r) => r.media_type === 'movie' || r.media_type === 'tv')
      .map((r) => normalizeSummary(r))
      .filter((s): s is MediaSummary => s !== null);
    return { page: raw.page ?? page, totalPages, hasMore: (raw.page ?? page) < totalPages, results };
  },

  async detail(type: MediaType, id: number): Promise<MediaDetail> {
    const data = await nativeGetJson<{
      media: RawMedia | null;
      logo: string | null;
      season: RawSeason | null;
      similar: RawMedia[] | { results?: RawMedia[] } | null;
      collection: { id: number; name: string; parts?: RawMedia[] } | null;
    }>(`/api/media/${type === 'tv' ? 'series' : 'movie'}/${id}`);
    if (!data?.media) throw new Error('Title not found');
    return normalizeDetail(type, data.media, {
      logo: data.logo,
      similar: Array.isArray(data.similar) ? data.similar : data.similar?.results ?? [],
      collection: data.collection,
      season: data.season,
    });
  },

  async season(id: number, season: number): Promise<SeasonDetail> {
    const raw = await nativeGetJson<RawSeason>(`/api/series/${id}/season/${season}`);
    return normalizeSeason(raw);
  },

  async playback(
    type: MediaType,
    id: number,
    opts: { season?: number; episode?: number; region?: string; imdbId?: string | null; preferences?: Record<string, unknown> } = {},
  ): Promise<PlaybackResponse> {
    const isLocalOrigin =
      typeof window !== 'undefined' &&
      (window.location.hostname === 'localhost' ||
        window.location.hostname === '127.0.0.1' ||
        window.location.protocol === 'capacitor:' ||
        window.location.protocol === 'tauri:');

    const fetchHtml = async (url: string): Promise<string> => {
      const tauriInvoke = getTauriInvoke();
      if (tauriInvoke) {
        return await tauriInvoke<string>('http_get_text', { url });
      }
      const res = await CapacitorHttp.get({
        url,
        headers: {
          Accept: 'text/html,application/xhtml+xml,*/*',
          'User-Agent': 'Mozilla/5.0 (Linux; Android 13; AppleWebKit/537.36) Chrome/120.0.0.0 Safari/537.36',
        },
        connectTimeout: 8000,
        readTimeout: 8000,
      });
      if (res.status < 200 || res.status >= 300) return '';
      return typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
    };

    const allSources = await bingeAndEmbedApiProvider.resolve({
      type,
      id,
      imdbId: opts.imdbId ?? null,
      season: opts.season ?? 1,
      episode: opts.episode ?? 1,
      region: opts.region ?? 'US',
      preferences: opts.preferences,
      fetchHtml,
    });
    const sources = isLocalOrigin ? allSources.filter((s) => s.providerId !== 'facilitoplay') : allSources;
    return { available: sources.length > 0, sources, trailer: null };
  },
};
