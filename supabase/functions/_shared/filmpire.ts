/**
 * Filmpire integration adapter.
 *
 * Filmpire (https://www.filmpire.cc) exposes:
 *   - Server-rendered catalog pages (/, /movies, /series) where every card
 *     carries a `data-media` JSON attribute with TMDB-compatible fields.
 *     Listing pages accept the filters  g (popular | top_rated | genre id),
 *     y (year range), l (original language), provider, p (page).
 *   - Public JSON endpoints used by its own front-end:
 *       GET /api/media/{movie|series}/{id}
 *       GET /api/series/{id}/season/{n}
 *       GET /api/search?q=&mode=title|keyword&page=
 *
 * Title identity is the TMDB id (Filmpire routes are /movies/{tmdbId} and
 * /series/{tmdbId}), which lets Play+ enrich with TMDB without a mapping table.
 *
 * Playback: Filmpire's /watch page only wraps third-party embed hosts that are
 * not rights holders. Those hosts are intentionally NOT integrated here; see
 * docs/FILMPIRE_INTEGRATION.md and playback.ts for the licensed-source model.
 */
import { config } from './env.ts';
import { fetchWithRetry, NotFoundError, ValidationError } from './http.ts';
import {
  normalizeDetail,
  normalizeSeason,
  normalizeSummary,
  type RawMedia,
  type RawSeason,
} from './normalize.ts';
import type { BrowseQuery, FeedRow, MediaSummary, MediaType, Paged, SeasonDetail, SearchMode } from './types.ts';
import type { MediaDetail } from './types.ts';

const UPSTREAM = 'filmpire';

function headers(accept: string) {
  return { 'User-Agent': config.userAgent, Accept: accept };
}

async function getText(path: string): Promise<string> {
  const res = await fetchWithRetry(`${config.filmpireBaseUrl}${path}`, {
    upstream: UPSTREAM,
    headers: headers('text/html'),
  });
  return res.text();
}

async function getJson<T>(path: string): Promise<T> {
  const res = await fetchWithRetry(`${config.filmpireBaseUrl}${path}`, {
    upstream: UPSTREAM,
    headers: headers('application/json'),
  });
  return (await res.json()) as T;
}

// ---------------------------------------------------------------------------
// HTML parsing helpers (regex-based: works identically on Deno and Node, and
// only relies on the stable `data-media` / `data-lane` contract).
// ---------------------------------------------------------------------------

const ENTITY: Record<string, string> = { quot: '"', amp: '&', lt: '<', gt: '>', apos: "'", nbsp: ' ' };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, code: string) => {
    if (code[0] === '#') {
      const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return ENTITY[code.toLowerCase()] ?? m;
  });
}

/** Extracts unique media cards (in document order) from an HTML fragment. */
export function extractCards(fragment: string, fallbackType?: MediaType): MediaSummary[] {
  const byKey = new Map<string, { raw: RawMedia; score: number; order: number }>();
  const re = /data-media=(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  let order = 0;
  while ((m = re.exec(fragment))) {
    let raw: RawMedia;
    try {
      raw = JSON.parse(decodeEntities(m[1] ?? m[2] ?? '')) as RawMedia;
    } catch {
      continue;
    }
    if (!raw || typeof raw.id !== 'number' || raw.id <= 0) continue;
    const type = (raw.media_type === 'tv' ? 'tv' : raw.media_type === 'movie' ? 'movie' : fallbackType) ?? 'movie';
    const key = `${type}:${raw.id}`;
    // Watchlist buttons repeat a card with partial data; keep the richest copy.
    const score = (raw.overview ? 2 : 0) + (raw.backdrop_path ? 1 : 0) + (raw.vote_average ? 1 : 0);
    const prev = byKey.get(key);
    if (!prev) byKey.set(key, { raw: { ...raw, media_type: type }, score, order: order++ });
    else if (score > prev.score) byKey.set(key, { raw: { ...raw, media_type: type }, score, order: prev.order });
  }
  return [...byKey.values()]
    .sort((a, b) => a.order - b.order)
    .map((e) => normalizeSummary(e.raw))
    .filter((s): s is MediaSummary => s !== null);
}

const LANE_KEYS: [RegExp, string, MediaType][] = [
  [/trending movies/i, 'trending_movies', 'movie'],
  [/trending series|trending shows|trending tv/i, 'trending_tv', 'tv'],
  [/popular movies/i, 'popular_movies', 'movie'],
  [/popular series|popular shows|popular tv/i, 'popular_tv', 'tv'],
  [/top rated movies/i, 'top_rated_movies', 'movie'],
  [/top rated series|top rated shows|top rated tv/i, 'top_rated_tv', 'tv'],
];

export interface ParsedHome {
  hero: MediaSummary[];
  rows: FeedRow[];
}

export function parseHome(html: string): ParsedHome {
  const chunks = html.split(/<section\b/i);
  const hero: MediaSummary[] = [];
  const rows: FeedRow[] = [];
  for (let i = 1; i < chunks.length; i++) {
    const chunk = chunks[i];
    const head = chunk.slice(0, 400);
    if (/data-recent/.test(head)) continue; // per-visitor local history lane
    const isLane = /data-lane/.test(head);
    if (!isLane) {
      if (hero.length === 0 && /h-\[80lvh\]|isolate/.test(head)) {
        hero.push(...extractCards(chunk));
      }
      continue;
    }
    const titleMatch = chunk.match(/<h2[^>]*>([^<]+)<\/h2>/i);
    const title = titleMatch ? decodeEntities(titleMatch[1]).trim() : '';
    const lane = LANE_KEYS.find(([re]) => re.test(title));
    if (!lane) continue;
    const items = extractCards(chunk, lane[2]);
    if (items.length) rows.push({ key: lane[1], type: lane[2], items });
  }
  return { hero, rows };
}

export function parseListing(html: string, type: MediaType, page: number): Paged<MediaSummary> {
  const results = extractCards(html, type).filter((r) => r.type === type);
  const pages = [...html.matchAll(/[?&](?:amp;)?p=(\d+)/g)].map((m) => Number(m[1])).filter(Number.isFinite);
  const hasMore = pages.some((p) => p > page) && results.length > 0;
  return { page, totalPages: null, hasMore, results };
}

// ---------------------------------------------------------------------------
// Public adapter API
// ---------------------------------------------------------------------------

export async function fetchHome(): Promise<ParsedHome> {
  return parseHome(await getText('/'));
}

const YEAR_RANGES = new Set(['before-1990', '1990-1999', '2000-2009', '2010-2019', '2020-present']);

export function buildListingPath(q: BrowseQuery): string {
  const params = new URLSearchParams();
  const g = q.genre && /^\d+$/.test(q.genre) ? q.genre : q.sort ?? 'popular';
  params.set('g', g);
  if (q.years) {
    if (!YEAR_RANGES.has(q.years)) throw new ValidationError(`Unsupported year range "${q.years}"`);
    params.set('y', q.years);
  }
  if (q.language) {
    if (!/^[a-z]{2}$/.test(q.language)) throw new ValidationError('Invalid language');
    params.set('l', q.language);
  }
  if (q.provider) {
    if (!/^[a-z]+$/.test(q.provider)) throw new ValidationError('Invalid provider');
    params.set('provider', q.provider);
  }
  const page = q.page ?? 1;
  if (page > 1) params.set('p', String(page));
  return `/${q.type === 'tv' ? 'series' : 'movies'}?${params.toString()}`;
}

export async function browse(q: BrowseQuery): Promise<Paged<MediaSummary>> {
  const html = await getText(buildListingPath(q));
  return parseListing(html, q.type, q.page ?? 1);
}

interface RawMediaResponse {
  media: RawMedia | null;
  logo: string | null;
  season: RawSeason | null;
  similar: RawMedia[] | { results?: RawMedia[] } | null;
  collection: { id: number; name: string; parts?: RawMedia[] } | null;
}

export async function fetchDetail(type: MediaType, id: number): Promise<MediaDetail> {
  const data = await getJson<RawMediaResponse>(`/api/media/${type === 'tv' ? 'series' : 'movie'}/${id}`);
  if (!data?.media) throw new NotFoundError('Title not found');
  return normalizeDetail(type, data.media, {
    logo: data.logo,
    similar: Array.isArray(data.similar) ? data.similar : data.similar?.results ?? [],
    collection: data.collection,
    season: data.season,
  });
}

export async function fetchSeason(id: number, season: number): Promise<SeasonDetail> {
  const raw = await getJson<RawSeason>(`/api/series/${id}/season/${season}`);
  if (!raw || !Array.isArray(raw.episodes)) throw new NotFoundError('Season not found');
  return normalizeSeason(raw);
}

interface RawSearch {
  page: number;
  total_pages: number;
  results: RawMedia[];
}

export async function search(query: string, mode: SearchMode, page: number): Promise<Paged<MediaSummary>> {
  const params = new URLSearchParams({ q: query, mode, page: String(page) });
  const raw = await getJson<RawSearch>(`/api/search?${params}`);
  const totalPages = Math.min(raw.total_pages ?? 1, 500);
  const results = (raw.results ?? [])
    .filter((r) => r.media_type === 'movie' || r.media_type === 'tv')
    .map((r) => normalizeSummary(r))
    .filter((s): s is MediaSummary => s !== null);
  return { page: raw.page ?? page, totalPages, hasMore: (raw.page ?? page) < totalPages, results };
}
