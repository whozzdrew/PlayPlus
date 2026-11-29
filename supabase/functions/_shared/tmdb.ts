/**
 * TMDB adapter — SUPPLEMENTARY metadata only.
 *
 * Filmpire remains the catalog of record. TMDB is used (when a key is set as a
 * server-side secret) for:
 *   - Regional watch availability (JustWatch data exposed by TMDB)
 *   - Localized titles/overviews (e.g. es-ES)
 *   - Exact-year filtering via /discover
 * The key is never sent to the client.
 */
import { config } from './env.ts';
import { fetchWithRetry } from './http.ts';
import { normalizeSummary, type RawMedia } from './normalize.ts';
import type { MediaDetail, MediaSummary, MediaType, Paged, WatchAvailability, WatchProvider } from './types.ts';

const BASE = 'https://api.themoviedb.org/3';
const UPSTREAM = 'tmdb';

async function tmdb<T>(path: string, params: Record<string, string> = {}): Promise<T> {
  const url = new URL(`${BASE}${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (config.tmdbReadToken) headers.Authorization = `Bearer ${config.tmdbReadToken}`;
  else if (config.tmdbApiKey) url.searchParams.set('api_key', config.tmdbApiKey);
  const res = await fetchWithRetry(url.toString(), { upstream: UPSTREAM, headers });
  return (await res.json()) as T;
}

interface RawProvider {
  provider_id: number;
  provider_name: string;
  logo_path: string | null;
}

interface RawRegion {
  link?: string;
  flatrate?: RawProvider[];
  free?: RawProvider[];
  ads?: RawProvider[];
  rent?: RawProvider[];
  buy?: RawProvider[];
}

const mapProviders = (list?: RawProvider[]): WatchProvider[] =>
  (list ?? []).map((p) => ({ id: p.provider_id, name: p.provider_name, logoPath: p.logo_path }));

export async function watchAvailability(type: MediaType, id: number, region: string): Promise<WatchAvailability> {
  const data = await tmdb<{ results?: Record<string, RawRegion> }>(`/${type}/${id}/watch/providers`);
  const r = data.results?.[region.toUpperCase()] ?? {};
  return {
    region: region.toUpperCase(),
    link: r.link ?? null,
    flatrate: mapProviders(r.flatrate),
    free: mapProviders(r.free),
    ads: mapProviders(r.ads),
    rent: mapProviders(r.rent),
    buy: mapProviders(r.buy),
  };
}

export async function availableRegions(type: MediaType, id: number): Promise<string[]> {
  const data = await tmdb<{ results?: Record<string, RawRegion> }>(`/${type}/${id}/watch/providers`);
  return Object.keys(data.results ?? {}).sort();
}

interface RawLocalized {
  title?: string;
  name?: string;
  overview?: string;
  tagline?: string;
  genres?: { id: number; name: string }[];
}

/** Overlays localized text fields onto a Filmpire detail record. */
export async function localizeDetail(detail: MediaDetail, language: string): Promise<MediaDetail> {
  const data = await tmdb<RawLocalized>(`/${detail.type}/${detail.id}`, { language });
  return {
    ...detail,
    title: data.title || data.name || detail.title,
    overview: data.overview || detail.overview,
    tagline: data.tagline || detail.tagline,
    genres: data.genres?.length ? data.genres : detail.genres,
  };
}

export async function discoverByYear(
  type: MediaType,
  year: number,
  opts: { genre?: string; sort?: 'popular' | 'top_rated'; language?: string; page: number },
): Promise<Paged<MediaSummary>> {
  const params: Record<string, string> = {
    page: String(opts.page),
    include_adult: 'false',
    sort_by: opts.sort === 'top_rated' ? 'vote_average.desc' : 'popularity.desc',
  };
  if (opts.sort === 'top_rated') params['vote_count.gte'] = '200';
  if (type === 'movie') params.primary_release_year = String(year);
  else params.first_air_date_year = String(year);
  if (opts.genre) params.with_genres = opts.genre;
  if (opts.language) params.with_original_language = opts.language;
  const data = await tmdb<{ page: number; total_pages: number; results: RawMedia[] }>(`/discover/${type}`, params);
  const totalPages = Math.min(data.total_pages ?? 1, 500);
  return {
    page: data.page,
    totalPages,
    hasMore: data.page < totalPages,
    results: data.results.map((r) => normalizeSummary(r, type)).filter((s): s is MediaSummary => s !== null),
  };
}
