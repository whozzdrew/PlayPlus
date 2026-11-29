import { Capacitor } from '@capacitor/core';
import type {
  ApiConfig,
  ApiErrorBody,
  BrowseQuery,
  HomeFeed,
  MediaDetail,
  MediaSummary,
  MediaType,
  Paged,
  PlaybackResponse,
  ProviderDescriptor,
  SearchMode,
  SeasonDetail,
  UserPlaybackPreferences,
  WatchAvailability,
} from '@shared/types';
import { directFilmpire } from './directFilmpire';

export function getStoredPlaybackPrefs(): UserPlaybackPreferences {
  const defaults: UserPlaybackPreferences = {
    preferredAudio: 'es-419',
    secondaryAudio: 'es-ES',
    thirdAudio: 'en',
    preferredSubtitles: 'es',
    preferredQuality: 'auto',
    preferredProvider: 'auto',
  };
  try {
    const raw = localStorage.getItem('playplus.playback_prefs');
    if (!raw) return defaults;
    return { ...defaults, ...(JSON.parse(raw) as Partial<UserPlaybackPreferences>) };
  } catch {
    return defaults;
  }
}

function resolveBaseUrl(): string {
  const explicit = import.meta.env.VITE_API_BASE_URL as string | undefined;
  if (explicit) return explicit.replace(/\/$/, '');
  const sbUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  if (sbUrl && !import.meta.env.DEV) {
    return `${sbUrl.replace(/\/$/, '')}/functions/v1/api`;
  }
  return '/api';
}

const BASE = resolveBaseUrl();
const ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function request<T>(path: string, signal?: AbortSignal): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (ANON_KEY && BASE.includes('/functions/v1/')) {
    headers.apikey = ANON_KEY;
    headers.Authorization = `Bearer ${ANON_KEY}`;
  }
  const res = await fetch(`${BASE}${path}`, { headers, signal });
  if (!res.ok) {
    let body: ApiErrorBody | null = null;
    try {
      body = (await res.json()) as ApiErrorBody;
    } catch {
      // non-json
    }
    throw new ApiError(res.status, body?.error?.code ?? 'http_error', body?.error?.message ?? `HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

function isNativeOrDesktop(): boolean {
  return Capacitor.isNativePlatform() || (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window);
}

async function withNativeFallback<T>(path: string, fallback: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  try {
    return await request<T>(path, signal);
  } catch (err) {
    if (isNativeOrDesktop()) {
      return await fallback();
    }
    throw err;
  }
}

export const api = {
  config: () => withNativeFallback<ApiConfig>('/config', async () => directFilmpire.config()),
  home: () => withNativeFallback<HomeFeed>('/home', () => directFilmpire.home()),
  browse: (q: BrowseQuery) => {
    const p = new URLSearchParams({ type: q.type });
    if (q.sort) p.set('sort', q.sort);
    if (q.genre) p.set('genre', q.genre);
    if (q.years) p.set('years', q.years);
    if (q.year) p.set('year', String(q.year));
    if (q.language) p.set('language', q.language);
    if (q.provider) p.set('provider', q.provider);
    if (q.page) p.set('page', String(q.page));
    return withNativeFallback<Paged<MediaSummary>>(`/browse?${p}`, () => directFilmpire.browse(q));
  },
  search: (q: string, mode: SearchMode = 'title', page = 1, signal?: AbortSignal) => {
    const p = new URLSearchParams({ q, mode, page: String(page) });
    return withNativeFallback<Paged<MediaSummary>>(`/search?${p}`, () => directFilmpire.search(q, mode, page), signal);
  },
  detail: (type: MediaType, id: number, lang: 'es' | 'en' = 'es') =>
    withNativeFallback<MediaDetail>(`/title/${type}/${id}?lang=${lang}`, () => directFilmpire.detail(type, id)),
  season: (id: number, season: number) =>
    withNativeFallback<SeasonDetail>(`/title/tv/${id}/season/${season}`, () => directFilmpire.season(id, season)),
  availability: (type: MediaType, id: number, region: string) =>
    request<WatchAvailability>(`/title/${type}/${id}/availability?region=${encodeURIComponent(region)}`),
  playback: (
    type: MediaType,
    id: number,
    opts: { season?: number; episode?: number; region?: string; imdbId?: string | null; preferences?: Partial<UserPlaybackPreferences> } = {},
  ) => {
    const prefs = { ...getStoredPlaybackPrefs(), ...opts.preferences };
    const p = new URLSearchParams();
    if (opts.season !== undefined) p.set('season', String(opts.season));
    if (opts.episode !== undefined) p.set('episode', String(opts.episode));
    if (opts.region) p.set('region', opts.region);
    p.set('preferred_audio', prefs.preferredAudio);
    p.set('secondary_audio', prefs.secondaryAudio);
    p.set('third_audio', prefs.thirdAudio);
    p.set('preferred_subtitles', prefs.preferredSubtitles);
    p.set('preferred_quality', prefs.preferredQuality);
    p.set('preferred_provider', prefs.preferredProvider);
    if (prefs.lastProvider) p.set('last_provider', prefs.lastProvider);
    const qs = p.toString();
    return request<PlaybackResponse>(`/title/${type}/${id}/playback${qs ? `?${qs}` : ''}`).catch((err) => {
      if (isNativeOrDesktop() || (err instanceof ApiError && err.status === 404)) {
        return directFilmpire.playback(type, id, { ...opts, preferences: prefs });
      }
      throw err;
    });
  },
  providers: () => request<{ providers: ProviderDescriptor[] }>('/providers'),
  testProvider: async (id: string) => {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (ANON_KEY && BASE.includes('/functions/v1/')) {
      headers.apikey = ANON_KEY;
      headers.Authorization = `Bearer ${ANON_KEY}`;
    }
    const res = await fetch(`${BASE}/providers/${encodeURIComponent(id)}/test`, { method: 'POST', headers });
    return (await res.json()) as { ok: boolean; status: number; latencyMs: number; message: string };
  },
  toggleProvider: async (id: string) => {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (ANON_KEY && BASE.includes('/functions/v1/')) {
      headers.apikey = ANON_KEY;
      headers.Authorization = `Bearer ${ANON_KEY}`;
    }
    const res = await fetch(`${BASE}/providers/${encodeURIComponent(id)}/toggle`, { method: 'POST', headers });
    if (!res.ok) throw new ApiError(res.status, 'forbidden', 'Cannot toggle unverified provider');
    return (await res.json()) as { provider: ProviderDescriptor };
  },
  setProviderPriority: async (id: string, delta: number) => {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (ANON_KEY && BASE.includes('/functions/v1/')) {
      headers.apikey = ANON_KEY;
      headers.Authorization = `Bearer ${ANON_KEY}`;
    }
    const res = await fetch(`${BASE}/providers/${encodeURIComponent(id)}/priority?delta=${delta}`, { method: 'POST', headers });
    return (await res.json()) as { provider: ProviderDescriptor };
  },
  adminStatus: () =>
    request<{
      catalogDb: boolean;
      totals: { total: number; movies: number; series: number; sources: number };
      lastSync: { started_at?: string; status?: string; items_upserted?: number; error?: string } | null;
      providers: ProviderDescriptor[];
    }>('/admin/status'),
};
