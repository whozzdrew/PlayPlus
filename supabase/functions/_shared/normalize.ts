/**
 * Converts TMDB-shaped payloads (as returned by Filmpire and TMDB) into the
 * Play+ domain model. All provider adapters funnel through here so the client
 * never depends on an upstream schema.
 */
import type {
  CastMember,
  CrewMember,
  Episode,
  MediaDetail,
  MediaSummary,
  MediaType,
  SeasonDetail,
  SeasonSummary,
  Video,
} from './types.ts';

export interface RawMedia {
  id: number;
  media_type?: string;
  title?: string;
  name?: string;
  original_title?: string;
  original_name?: string;
  overview?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  release_date?: string;
  first_air_date?: string;
  vote_average?: number;
  vote_count?: number;
  genre_ids?: number[];
  genres?: { id: number; name: string }[];
  original_language?: string;
  adult?: boolean;
  softcore?: boolean;
  [k: string]: unknown;
}

export interface RawEpisode {
  id: number;
  season_number: number;
  episode_number: number;
  name?: string;
  overview?: string;
  still_path?: string | null;
  air_date?: string | null;
  runtime?: number | null;
  vote_average?: number;
}

export interface RawSeason {
  season_number: number;
  name?: string;
  overview?: string;
  air_date?: string | null;
  poster_path?: string | null;
  episode_count?: number;
  episodes?: RawEpisode[];
}

const TMDB_IMG = /^https?:\/\/image\.tmdb\.org\/t\/p\/[a-z0-9]+(\/.+)$/i;

/** Accepts a TMDB path ("/abc.jpg") or full TMDB image URL and returns the path. */
export function imagePath(v: unknown): string | null {
  if (typeof v !== 'string' || !v) return null;
  if (v.startsWith('/')) return v;
  const m = v.match(TMDB_IMG);
  return m ? m[1] : null;
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function yearOf(date: string | null): number | null {
  if (!date) return null;
  const y = Number(date.slice(0, 4));
  return Number.isFinite(y) && y > 1800 ? y : null;
}

export function normalizeSummary(raw: RawMedia, forcedType?: MediaType): MediaSummary | null {
  if (!raw || typeof raw.id !== 'number') return null;
  if (raw.adult === true || raw.softcore === true) return null;
  const type: MediaType = forcedType ?? (raw.media_type === 'tv' ? 'tv' : 'movie');
  const title = str(raw.title) ?? str(raw.name) ?? str(raw.original_title) ?? str(raw.original_name);
  if (!title) return null;
  const releaseDate = type === 'tv' ? str(raw.first_air_date) ?? str(raw.release_date) : str(raw.release_date) ?? str(raw.first_air_date);
  const rating = num(raw.vote_average);
  return {
    id: raw.id,
    type,
    title,
    overview: str(raw.overview) ?? '',
    posterPath: imagePath(raw.poster_path),
    backdropPath: imagePath(raw.backdrop_path),
    releaseDate,
    year: yearOf(releaseDate),
    rating: rating && rating > 0 ? Math.round(rating * 10) / 10 : null,
    voteCount: num(raw.vote_count),
    genreIds: Array.isArray(raw.genre_ids) ? raw.genre_ids : Array.isArray(raw.genres) ? raw.genres.map((g) => g.id) : [],
    originalLanguage: str(raw.original_language),
  };
}

export function normalizeEpisode(e: RawEpisode): Episode {
  const rating = num(e.vote_average);
  return {
    id: e.id,
    seasonNumber: e.season_number,
    episodeNumber: e.episode_number,
    name: str(e.name) ?? `Episode ${e.episode_number}`,
    overview: str(e.overview) ?? '',
    stillPath: imagePath(e.still_path),
    airDate: str(e.air_date),
    runtime: num(e.runtime),
    rating: rating && rating > 0 ? Math.round(rating * 10) / 10 : null,
  };
}

export function normalizeSeasonSummary(s: RawSeason): SeasonSummary {
  return {
    seasonNumber: s.season_number,
    name: str(s.name) ?? `Season ${s.season_number}`,
    overview: str(s.overview) ?? '',
    episodeCount: num(s.episode_count) ?? (Array.isArray(s.episodes) ? s.episodes.length : 0),
    airDate: str(s.air_date),
    posterPath: imagePath(s.poster_path),
  };
}

export function normalizeSeason(s: RawSeason): SeasonDetail {
  const episodes = (s.episodes ?? []).map(normalizeEpisode).sort((a, b) => a.episodeNumber - b.episodeNumber);
  return { ...normalizeSeasonSummary(s), episodeCount: episodes.length, episodes };
}

function normalizeVideos(raw: unknown): Video[] {
  const list = (raw as { results?: unknown[] })?.results;
  if (!Array.isArray(list)) return [];
  const videos: Video[] = [];
  for (const v of list as Record<string, unknown>[]) {
    const site = v.site === 'YouTube' || v.site === 'Vimeo' ? v.site : null;
    const key = str(v.key);
    if (!site || !key) continue;
    videos.push({ key, site, name: str(v.name) ?? 'Video', type: str(v.type) ?? 'Video', official: v.official === true });
  }
  // Official trailers first, then teasers, then the rest.
  const rank = (v: Video) => (v.type === 'Trailer' ? 0 : v.type === 'Teaser' ? 1 : 2) - (v.official ? 0.5 : 0);
  return videos.sort((a, b) => rank(a) - rank(b));
}

interface DetailExtras {
  logo?: string | null;
  similar?: RawMedia[];
  collection?: { id: number; name: string; parts?: RawMedia[] } | null;
  season?: RawSeason | null;
}

export function normalizeDetail(type: MediaType, raw: RawMedia, extras: DetailExtras = {}): MediaDetail {
  const base = normalizeSummary({ ...raw, adult: false, softcore: false }, type);
  if (!base) throw new Error('Invalid media payload');
  const credits = (raw.credits ?? {}) as { cast?: Record<string, unknown>[]; crew?: Record<string, unknown>[] };
  const cast: CastMember[] = (credits.cast ?? []).slice(0, 30).map((c) => ({
    id: Number(c.id),
    name: str(c.name) ?? '',
    character: str(c.character) ?? '',
    profilePath: imagePath(c.profile_path),
  }));
  const crewJobs = new Set(['Director', 'Screenplay', 'Writer', 'Creator', 'Executive Producer', 'Original Music Composer', 'Director of Photography']);
  const crew: CrewMember[] = (credits.crew ?? [])
    .filter((c) => crewJobs.has(String(c.job)))
    .slice(0, 20)
    .map((c) => ({ id: Number(c.id), name: str(c.name) ?? '', job: String(c.job) }));
  for (const c of (raw.created_by as Record<string, unknown>[] | undefined) ?? []) {
    crew.unshift({ id: Number(c.id), name: str(c.name) ?? '', job: 'Creator' });
  }
  const runtime =
    num(raw.runtime) ?? (Array.isArray(raw.episode_run_time) && raw.episode_run_time.length ? num(raw.episode_run_time[0]) : null);
  const seasons = Array.isArray(raw.seasons)
    ? (raw.seasons as RawSeason[]).map(normalizeSeasonSummary).filter((s) => s.episodeCount > 0)
    : [];
  return {
    ...base,
    tagline: str(raw.tagline),
    genres: Array.isArray(raw.genres) ? raw.genres.map((g) => ({ id: g.id, name: g.name })) : [],
    runtime: runtime && runtime > 0 ? runtime : null,
    status: str(raw.status),
    logoPath: imagePath(extras.logo),
    imdbId: str(raw.imdb_id),
    homepage: str(raw.homepage),
    originCountry: Array.isArray(raw.origin_country) ? (raw.origin_country as string[]) : [],
    spokenLanguages: Array.isArray(raw.spoken_languages)
      ? (raw.spoken_languages as Record<string, unknown>[]).map((l) => str(l.english_name) ?? str(l.name) ?? '').filter(Boolean)
      : [],
    companies: Array.isArray(raw.production_companies)
      ? (raw.production_companies as Record<string, unknown>[]).map((c) => str(c.name) ?? '').filter(Boolean)
      : [],
    networks: Array.isArray(raw.networks) ? (raw.networks as Record<string, unknown>[]).map((n) => str(n.name) ?? '').filter(Boolean) : [],
    cast,
    crew,
    videos: normalizeVideos(raw.videos),
    seasons,
    numberOfSeasons: num(raw.number_of_seasons),
    numberOfEpisodes: num(raw.number_of_episodes),
    similar: (extras.similar ?? []).map((s) => normalizeSummary(s, (s.media_type as MediaType) ?? type)).filter((s): s is MediaSummary => s !== null),
    collection: extras.collection
      ? {
          id: extras.collection.id,
          name: extras.collection.name,
          parts: (extras.collection.parts ?? [])
            .map((p) => normalizeSummary(p, 'movie'))
            .filter((s): s is MediaSummary => s !== null)
            .sort((a, b) => (a.releaseDate ?? '9999').localeCompare(b.releaseDate ?? '9999')),
        }
      : null,
    initialSeason: extras.season && Array.isArray(extras.season.episodes) ? normalizeSeason(extras.season) : null,
  };
}
