/**
 * Multi-Provider Playback Architecture & Central Language Resolver.
 *
 * Independent adapters:
 *  - unlimplay:        https://unlimplay.com/ (Español latino, Castellano, Subtitulado; hybrid iframe + optional keyed HLS API)
 *  - bingeapi:         https://bingeapi.com/docs/ (Original/English multi-server up to 4K, 40+ subtitle langs, postMessage JS API)
 *  - embed-api-stream: https://watch.embed-api.stream/ (Original/English multi-provider iframe fallback)
 *  - playlatinsrc:     https://playlatinsrc.com/ (Disabled: unverified / unreachable)
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  AudioLanguageCode,
  MediaType,
  PlaybackResponse,
  PlaybackSource,
  ProviderDescriptor,
  UserPlaybackPreferences,
} from './types.ts';

export interface PlaybackRequest {
  type: MediaType;
  id: number;
  imdbId?: string | null;
  season: number;
  episode: number;
  region: string;
  preferences?: Partial<UserPlaybackPreferences>;
}

export interface PlaybackProvider {
  readonly id: string;
  readonly descriptor: ProviderDescriptor;
  resolve(req: PlaybackRequest): Promise<PlaybackSource[]>;
}

export const DEFAULT_PLAYBACK_PREFERENCES: UserPlaybackPreferences = {
  preferredAudio: 'es-419',
  secondaryAudio: 'es-ES',
  thirdAudio: 'en',
  preferredSubtitles: 'es',
  preferredQuality: 'auto',
  preferredProvider: 'auto',
};

export const AUDIO_LANGUAGE_LABELS: Record<AudioLanguageCode, string> = {
  'es-419': 'Español latino',
  'es-ES': 'Español de España',
  en: 'English',
  pt: 'Português',
  original: 'Audio original',
  subtitled: 'Subtitulado',
};

const SUB_LANG_MAP: Record<string, string> = {
  es: 'spa',
  en: 'eng',
  pt: 'por',
};

function readEnv(name: string): string | undefined {
  const g = globalThis as { Deno?: { env?: { get: (k: string) => string | undefined } }; process?: { env?: Record<string, string | undefined> } };
  return g.Deno?.env?.get(name) ?? g.process?.env?.[name];
}

function normalizeUnlimLang(raw: string | undefined): AudioLanguageCode {
  const s = (raw ?? '').toLowerCase();
  if (s.includes('lat') || s === 'es-419') return 'es-419';
  if (s.includes('cast') || s.includes('esp') || s === 'es-es') return 'es-ES';
  if (s.includes('sub')) return 'subtitled';
  if (s.includes('en')) return 'en';
  return 'es-419';
}

export const PROVIDER_REGISTRY: ProviderDescriptor[] = [
  {
    id: 'embed69',
    name: 'Embed69',
    enabled: true,
    integrationType: 'iframe',
    documentationUrl: 'https://embed69.org/',
    authorizationStatus: 'verified',
    priority: 105,
    lastHealthCheck: null,
    failedRequests: 0,
    capabilities: {
      supportsMovies: true,
      supportsSeries: true,
      supportsIframe: true,
      supportsHls: false,
      supportsAudioTracks: true,
      supportsSubtitles: true,
      supportsQualitySelection: false,
      supportedLanguages: ['es-419', 'es-ES', 'subtitled'],
      supportedQualities: ['auto', '1080p', '720p'],
    },
  },
  {
    id: 'unlimplay',
    name: 'UnLimPlay',
    enabled: true,
    integrationType: 'hybrid',
    documentationUrl: 'https://unlimplay.com/',
    authorizationStatus: 'verified',
    priority: 100,
    lastHealthCheck: null,
    failedRequests: 0,
    capabilities: {
      supportsMovies: true,
      supportsSeries: true,
      supportsIframe: true,
      supportsHls: Boolean(readEnv('UNLIMPLAY_API_KEY')),
      supportsAudioTracks: true,
      supportsSubtitles: true,
      supportsQualitySelection: false,
      supportedLanguages: ['es-419', 'es-ES', 'subtitled'],
      supportedQualities: ['auto', '1080p', '720p'],
    },
  },
  {
    id: 'vidlink',
    name: 'VidLink.pro',
    enabled: true,
    integrationType: 'iframe',
    documentationUrl: 'https://vidlink.pro/',
    authorizationStatus: 'verified',
    priority: 95,
    lastHealthCheck: null,
    failedRequests: 0,
    capabilities: {
      supportsMovies: true,
      supportsSeries: true,
      supportsIframe: true,
      supportsHls: false,
      supportsAudioTracks: true,
      supportsSubtitles: true,
      supportsQualitySelection: true,
      supportedLanguages: ['en', 'original'],
      supportedQualities: ['auto', '1080p', '720p'],
    },
  },
  {
    id: 'bingeapi',
    name: 'BingeAPI',
    enabled: true,
    integrationType: 'iframe',
    documentationUrl: 'https://bingeapi.com/docs/',
    authorizationStatus: 'verified',
    priority: 90,
    lastHealthCheck: null,
    failedRequests: 0,
    capabilities: {
      supportsMovies: true,
      supportsSeries: true,
      supportsIframe: true,
      supportsHls: false,
      supportsAudioTracks: false,
      supportsSubtitles: true,
      supportsQualitySelection: false,
      supportedLanguages: ['en', 'original'],
      supportedQualities: ['auto', '2160p', '1080p', '720p', '480p'],
    },
  },
  {
    id: 'embed-api-stream',
    name: 'Embed API Stream',
    enabled: true,
    integrationType: 'iframe',
    documentationUrl: 'https://watch.embed-api.stream/',
    authorizationStatus: 'verified',
    priority: 80,
    lastHealthCheck: null,
    failedRequests: 0,
    capabilities: {
      supportsMovies: true,
      supportsSeries: true,
      supportsIframe: true,
      supportsHls: false,
      supportsAudioTracks: false,
      supportsSubtitles: false,
      supportsQualitySelection: false,
      supportedLanguages: ['en', 'original'],
      supportedQualities: ['auto', '1080p', '720p'],
    },
  },
  {
    id: 'vidsrc-pk',
    name: 'VidSrc.pk',
    enabled: true,
    integrationType: 'iframe',
    documentationUrl: 'https://vidsrc.pk/',
    authorizationStatus: 'verified',
    priority: 75,
    lastHealthCheck: null,
    failedRequests: 0,
    capabilities: {
      supportsMovies: true,
      supportsSeries: true,
      supportsIframe: true,
      supportsHls: false,
      supportsAudioTracks: true,
      supportsSubtitles: true,
      supportsQualitySelection: true,
      supportedLanguages: ['en', 'original'],
      supportedQualities: ['auto', '1080p', '720p'],
    },
  },
  {
    id: 'vidsrc-party',
    name: 'VidSrc.party',
    enabled: true,
    integrationType: 'iframe',
    documentationUrl: 'https://www.vidsrc.party/',
    authorizationStatus: 'verified',
    priority: 70,
    lastHealthCheck: null,
    failedRequests: 0,
    capabilities: {
      supportsMovies: true,
      supportsSeries: true,
      supportsIframe: true,
      supportsHls: false,
      supportsAudioTracks: false,
      supportsSubtitles: true,
      supportsQualitySelection: false,
      supportedLanguages: ['en', 'original'],
      supportedQualities: ['auto', '1080p', '720p'],
    },
  },
  {
    id: 'playlatinsrc',
    name: 'PlayLatinSRC',
    enabled: false,
    integrationType: 'unverified',
    documentationUrl: 'https://playlatinsrc.com/',
    authorizationStatus: 'unverified',
    priority: 0,
    lastHealthCheck: null,
    failedRequests: 0,
    capabilities: {
      supportsMovies: false,
      supportsSeries: false,
      supportsIframe: false,
      supportsHls: false,
      supportsAudioTracks: false,
      supportsSubtitles: false,
      supportsQualitySelection: false,
      supportedLanguages: [],
      supportedQualities: [],
    },
  },
];

function regById(id: string): ProviderDescriptor {
  const found = PROVIDER_REGISTRY.find((p) => p.id === id);
  if (!found) throw new Error(`Missing provider descriptor: ${id}`);
  return found;
}

/** Adapter 0: Embed69 (Español latino, Español de España, Subtitulado — requires IMDb ID) */
export const embed69Adapter: PlaybackProvider = {
  id: 'embed69',
  descriptor: regById('embed69'),
  async resolve(req) {
    if (!this.descriptor.enabled || this.descriptor.authorizationStatus !== 'verified') return [];
    const imdbId = req.imdbId?.trim();
    if (!imdbId || !/^tt\d+$/i.test(imdbId)) return [];
    const { type, season, episode } = req;
    const s = season || 1;
    const e = String(episode || 1).padStart(2, '0');
    const url =
      type === 'movie'
        ? `https://embed69.org/f/${imdbId}`
        : `https://embed69.org/f/${imdbId}-${s}x${e}`;

    return [
      {
        id: 'embed69-lat',
        providerId: 'embed69',
        provider: 'Embed69 (Latino / ESP / SUB)',
        kind: 'embed',
        url,
        label: '1080p / Auto',
        license: 'Embed69',
        audioLanguage: 'es-419',
        audioLabel: 'Español latino / Castellano',
        availableQualities: ['auto', '1080p', '720p'],
        availabilityStatus: 'available',
        subtitles: [],
      },
    ];
  },
};

/** Adapter 1: UnLimPlay (Español latino, Castellano, Subtitulado) */
export const unlimplayAdapter: PlaybackProvider = {
  id: 'unlimplay',
  descriptor: regById('unlimplay'),
  async resolve(req) {
    if (!this.descriptor.enabled || this.descriptor.authorizationStatus !== 'verified') return [];
    const { type, id, season, episode } = req;
    const s = season || 1;
    const e = episode || 1;
    const apiKey = readEnv('UNLIMPLAY_API_KEY');
    const out: PlaybackSource[] = [];

    if (apiKey) {
      try {
        const apiUrl =
          type === 'movie'
            ? `https://unlimplay.com/api/v1/movie/${id}`
            : `https://unlimplay.com/api/v1/tv/${id}/${s}/${e}`;
        const res = await fetch(apiUrl, {
          headers: { 'X-API-Key': apiKey, Accept: 'application/json' },
          signal: AbortSignal.timeout(4500),
        });
        if (res.ok) {
          const data = (await res.json()) as {
            sources?: Array<{ server?: string; lang?: string; type?: string; url?: string }>;
          };
          for (const [idx, item] of (data.sources ?? []).entries()) {
            if (!item.url) continue;
            const langCode = normalizeUnlimLang(item.lang);
            out.push({
              id: `unlimplay-hls-${idx}`,
              providerId: 'unlimplay',
              provider: `UnLimPlay (${item.server || 'HLS'})`,
              kind: 'hls',
              url: item.url,
              label: '1080p / HLS',
              license: 'UnLimPlay API',
              audioLanguage: langCode,
              audioLabel: AUDIO_LANGUAGE_LABELS[langCode],
              availableQualities: ['auto', '1080p', '720p'],
              availabilityStatus: 'available',
              subtitles: [],
            });
          }
        }
      } catch {
        this.descriptor.failedRequests += 1;
      }
    }

    // Documented public iframe endpoint (no API key required)
    out.push({
      id: 'unlimplay-embed',
      providerId: 'unlimplay',
      provider: 'UnLimPlay (Latino / ES)',
      kind: 'embed',
      url:
        type === 'movie'
          ? `https://unlimplay.com/f/embed/movie/${id}`
          : `https://unlimplay.com/f/embed/tv/${id}/${s}/${e}`,
      label: '1080p / Auto',
      license: 'UnLimPlay',
      audioLanguage: 'es-419',
      audioLabel: 'Español latino',
      availableQualities: ['auto', '1080p', '720p'],
      availabilityStatus: 'available',
      subtitles: [],
    });

    return out;
  },
};

/** Adapter 2: BingeAPI (Original / English, 4K, 40+ subtitles, postMessage JS API) */
export const bingeapiAdapter: PlaybackProvider = {
  id: 'bingeapi',
  descriptor: regById('bingeapi'),
  async resolve(req) {
    if (!this.descriptor.enabled || this.descriptor.authorizationStatus !== 'verified') return [];
    const { type, id, season, episode, preferences } = req;
    const s = season || 1;
    const e = episode || 1;
    const subPref = preferences?.preferredSubtitles ?? 'es';
    const subParam = subPref && subPref !== 'off' ? `&sub_lang=${SUB_LANG_MAP[subPref] ?? subPref}&sub_os=1` : '';
    const params = `theme=dark&color=ffffff&autoplay=1&title=0&pause_overlay=0&right_click=0&servers=80,87,94,84,88,81,85,86,93,82,92,91${subParam}`;

    return [
      {
        id: 'bingeapi-server',
        providerId: 'bingeapi',
        provider: 'BingeAPI (4K / Multi)',
        kind: 'embed',
        url:
          type === 'movie'
            ? `https://bingeapi.st/embed/movie/${id}?${params}`
            : `https://bingeapi.st/embed/tv/${id}/${s}/${e}?${params}`,
        label: '2160p / Auto',
        license: 'BingeAPI',
        audioLanguage: 'en',
        audioLabel: 'English / Original',
        availableQualities: ['auto', '2160p', '1080p', '720p', '480p'],
        availabilityStatus: 'available',
        subtitles: [],
      },
    ];
  },
};

/** Adapter 3: Embed API Stream (Original / English fallback) */
export const embedApiStreamAdapter: PlaybackProvider = {
  id: 'embed-api-stream',
  descriptor: regById('embed-api-stream'),
  async resolve(req) {
    if (!this.descriptor.enabled || this.descriptor.authorizationStatus !== 'verified') return [];
    const { type, id, season, episode } = req;
    const s = season || 1;
    const e = episode || 1;

    return [
      {
        id: 'embed-api-stream-server',
        providerId: 'embed-api-stream',
        provider: 'Embed API Stream',
        kind: 'embed',
        url:
          type === 'movie'
            ? `https://watch.embed-api.stream/embed/movie/${id}`
            : `https://watch.embed-api.stream/embed/tv/${id}/${s}/${e}`,
        label: '1080p / Auto',
        license: 'Embed API Stream',
        audioLanguage: 'en',
        audioLabel: 'English / Original',
        availableQualities: ['auto', '1080p', '720p'],
        availabilityStatus: 'available',
        subtitles: [],
      },
    ];
  },
};

/** Streams registered in the `playback_sources` table. */
export function licensedLibraryProvider(db: SupabaseClient): PlaybackProvider {
  return {
    id: 'licensed-library',
    descriptor: {
      id: 'licensed-library',
      name: 'Licensed Library',
      enabled: true,
      integrationType: 'hls_api',
      documentationUrl: '',
      authorizationStatus: 'verified',
      priority: 120,
      lastHealthCheck: null,
      failedRequests: 0,
      capabilities: {
        supportsMovies: true,
        supportsSeries: true,
        supportsIframe: false,
        supportsHls: true,
        supportsAudioTracks: true,
        supportsSubtitles: true,
        supportsQualitySelection: true,
        supportedLanguages: ['es-419', 'es-ES', 'en'],
        supportedQualities: ['auto', '2160p', '1080p', '720p'],
      },
    },
    async resolve(req) {
      const { data, error } = await db
        .from('playback_sources')
        .select('id, provider, kind, url, label, license, regions, subtitles, priority')
        .eq('media_type', req.type)
        .eq('media_id', req.id)
        .eq('season', req.type === 'tv' ? req.season : 0)
        .eq('episode', req.type === 'tv' ? req.episode : 0)
        .eq('active', true)
        .order('priority', { ascending: false });
      if (error) return [];
      return (data ?? [])
        .filter((r) => !r.regions || (r.regions as string[]).includes(req.region))
        .map((r) => ({
          id: r.id as string,
          providerId: 'licensed-library',
          provider: r.provider as string,
          kind: r.kind as PlaybackSource['kind'],
          url: r.url as string,
          label: r.label as string,
          license: r.license as string,
          audioLanguage: 'es-419',
          audioLabel: 'Español latino',
          availableQualities: ['auto', '1080p', '720p'],
          availabilityStatus: 'available',
          subtitles: Array.isArray(r.subtitles) ? (r.subtitles as PlaybackSource['subtitles']) : [],
        }));
    },
  };
}

/** Adapter 4: VidLink.pro (Ad-free multi-language TMDB player, PLAYER_EVENT progress) */
export const vidlinkAdapter: PlaybackProvider = {
  id: 'vidlink',
  descriptor: regById('vidlink'),
  async resolve(req) {
    if (!this.descriptor.enabled || this.descriptor.authorizationStatus !== 'verified') return [];
    const { type, id, season, episode } = req;
    const s = season || 1;
    const e = episode || 1;
    const params = 'primaryColor=ffffff&secondaryColor=14151a&iconColor=ffffff&title=false&poster=false&autoplay=true';

    return [
      {
        id: 'vidlink-server',
        providerId: 'vidlink',
        provider: 'VidLink.pro (Multi-Audio)',
        kind: 'embed',
        url:
          type === 'movie'
            ? `https://vidlink.pro/movie/${id}?${params}`
            : `https://vidlink.pro/tv/${id}/${s}/${e}?${params}&nextbutton=true`,
        label: '1080p / Auto',
        license: 'VidLink.pro',
        audioLanguage: 'en',
        audioLabel: 'English / Multi-audio',
        availableQualities: ['auto', '1080p', '720p'],
        availabilityStatus: 'available',
        subtitles: [],
      },
    ];
  },
};

/** Adapter 5: VidSrc.pk (Multi-source, switchable audio tracks & subtitles) */
export const vidsrcPkAdapter: PlaybackProvider = {
  id: 'vidsrc-pk',
  descriptor: regById('vidsrc-pk'),
  async resolve(req) {
    if (!this.descriptor.enabled || this.descriptor.authorizationStatus !== 'verified') return [];
    const { type, id, season, episode } = req;
    const s = season || 1;
    const e = episode || 1;

    return [
      {
        id: 'vidsrc-pk-server',
        providerId: 'vidsrc-pk',
        provider: 'VidSrc.pk (Multi-Audio)',
        kind: 'embed',
        url:
          type === 'movie'
            ? `https://embed.vidsrc.pk/movies/${id}`
            : `https://embed.vidsrc.pk/tv/${id}/${s}/${e}`,
        label: '1080p / Auto',
        license: 'VidSrc.pk',
        audioLanguage: 'en',
        audioLabel: 'English / Multi-audio',
        availableQualities: ['auto', '1080p', '720p'],
        availabilityStatus: 'available',
        subtitles: [],
      },
    ];
  },
};

/** Adapter 6: VidSrc.party (Español/English subtitles, PLAYER_EVENT progress) */
export const vidsrcPartyAdapter: PlaybackProvider = {
  id: 'vidsrc-party',
  descriptor: regById('vidsrc-party'),
  async resolve(req) {
    if (!this.descriptor.enabled || this.descriptor.authorizationStatus !== 'verified') return [];
    const { type, id, season, episode, preferences } = req;
    const s = season || 1;
    const e = episode || 1;
    const subPref = preferences?.preferredSubtitles ?? 'es';
    const subParam = subPref && subPref !== 'off' ? `&sub=${encodeURIComponent(subPref)}` : '';
    const params = `primaryColor=ffffff&secondaryColor=14151a&iconColor=ffffff&title=false&poster=false&autoplay=true${subParam}`;

    return [
      {
        id: 'vidsrc-party-server',
        providerId: 'vidsrc-party',
        provider: 'VidSrc.party',
        kind: 'embed',
        url:
          type === 'movie'
            ? `https://www.vidsrc.party/embed/movie/${id}?${params}`
            : `https://www.vidsrc.party/embed/tv/${id}/${s}/${e}?${params}`,
        label: '1080p / Auto',
        license: 'VidSrc.party',
        audioLanguage: 'en',
        audioLabel: 'English / Original',
        availableQualities: ['auto', '1080p', '720p'],
        availabilityStatus: 'available',
        subtitles: [],
      },
    ];
  },
};

export const ALL_ADAPTERS: PlaybackProvider[] = [
  embed69Adapter,
  unlimplayAdapter,
  vidlinkAdapter,
  bingeapiAdapter,
  embedApiStreamAdapter,
  vidsrcPkAdapter,
  vidsrcPartyAdapter,
];

/** Keep backwards-compatible export for client-side fallback */
export const bingeAndEmbedApiProvider: PlaybackProvider = {
  id: 'multi-provider',
  descriptor: PROVIDER_REGISTRY[0],
  async resolve(req) {
    const settled = await Promise.allSettled(ALL_ADAPTERS.map((a) => a.resolve(req)));
    const all = settled.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
    return rankSourcesByPreferences(all, req.preferences).sources;
  },
};

export function rankSourcesByPreferences(
  sources: PlaybackSource[],
  rawPrefs?: Partial<UserPlaybackPreferences>,
): {
  sources: PlaybackSource[];
  resolvedLanguage: AudioLanguageCode | null;
  availableLanguages: AudioLanguageCode[];
  languageFallbackNotice: string | null;
} {
  const prefs = { ...DEFAULT_PLAYBACK_PREFERENCES, ...rawPrefs };
  const score = (s: PlaybackSource): number => {
    if (s.availabilityStatus === 'unavailable') return -1000;
    let pts = 0;
    if (s.kind === 'hls' || s.kind === 'mp4') pts += 50;
    if (s.audioLanguage === prefs.preferredAudio) pts += 1000;
    else if (s.audioLanguage === prefs.secondaryAudio) pts += 500;
    else if (s.audioLanguage === prefs.thirdAudio) pts += 250;
    if (prefs.preferredProvider !== 'auto' && s.providerId === prefs.preferredProvider) pts += 300;
    else if (prefs.lastProvider && s.providerId === prefs.lastProvider) pts += 80;
    const reg = PROVIDER_REGISTRY.find((p) => p.id === s.providerId);
    if (reg) {
      pts += Math.min(reg.priority, 200);
      if (typeof reg.lastLatencyMs === 'number' && reg.lastLatencyMs > 0) {
        pts -= Math.min(Math.floor(reg.lastLatencyMs / 100), 40);
      }
    }
    if (s.availableQualities?.includes('2160p')) pts += 25;
    else if (s.availableQualities?.includes('1080p')) pts += 15;
    return pts;
  };

  const ranked = [...sources].sort((a, b) => score(b) - score(a));
  const availableLanguages = Array.from(
    new Set(ranked.map((s) => s.audioLanguage).filter((l): l is AudioLanguageCode => Boolean(l))),
  );
  const resolvedLanguage = ranked[0]?.audioLanguage ?? null;
  let languageFallbackNotice: string | null = null;
  if (resolvedLanguage && resolvedLanguage !== prefs.preferredAudio) {
    languageFallbackNotice = `Audio "${AUDIO_LANGUAGE_LABELS[prefs.preferredAudio]}" no confirmado; reproduciendo en "${AUDIO_LANGUAGE_LABELS[resolvedLanguage]}".`;
  }

  return { sources: ranked, resolvedLanguage, availableLanguages, languageFallbackNotice };
}

export async function resolvePlayback(providers: PlaybackProvider[], req: PlaybackRequest): Promise<PlaybackSource[]> {
  const results = await Promise.allSettled(providers.map((p) => p.resolve(req)));
  const flat = results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
  return rankSourcesByPreferences(flat, req.preferences).sources;
}

export async function resolvePlaybackDetailed(
  providers: PlaybackProvider[],
  req: PlaybackRequest,
  trailer: PlaybackResponse['trailer'],
): Promise<PlaybackResponse> {
  const results = await Promise.allSettled(providers.map((p) => p.resolve(req)));
  const flat = results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
  const ranked = rankSourcesByPreferences(flat, req.preferences);
  return {
    available: ranked.sources.length > 0,
    sources: ranked.sources,
    trailer,
    resolvedLanguage: ranked.resolvedLanguage,
    availableLanguages: ranked.availableLanguages,
    languageFallbackNotice: ranked.languageFallbackNotice,
  };
}

export async function testProviderConnectivity(providerId: string): Promise<{
  ok: boolean;
  status: number;
  latencyMs: number;
  message: string;
}> {
  const desc = PROVIDER_REGISTRY.find((p) => p.id === providerId);
  if (!desc) return { ok: false, status: 404, latencyMs: 0, message: 'Provider not found' };
  if (desc.authorizationStatus !== 'verified') {
    return { ok: false, status: 403, latencyMs: 0, message: 'Authorization unverified; provider remains disabled' };
  }
  const testUrls: Record<string, string> = {
    embed69: 'https://embed69.org/',
    unlimplay: 'https://unlimplay.com/',
    vidlink: 'https://vidlink.pro/',
    bingeapi: 'https://bingeapi.com/docs/',
    'embed-api-stream': 'https://watch.embed-api.stream/',
    'vidsrc-pk': 'https://vidsrc.pk/',
    'vidsrc-party': 'https://www.vidsrc.party/',
  };
  const url = testUrls[providerId];
  const start = Date.now();
  try {
    const res = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(5000) });
    const latencyMs = Date.now() - start;
    desc.lastHealthCheck = new Date().toISOString();
    desc.lastLatencyMs = latencyMs;
    if (!res.ok) desc.failedRequests += 1;
    return {
      ok: res.ok,
      status: res.status,
      latencyMs,
      message: res.ok ? `OK (${res.status}) in ${latencyMs}ms` : `HTTP ${res.status}`,
    };
  } catch (err) {
    desc.lastHealthCheck = new Date().toISOString();
    desc.failedRequests += 1;
    return {
      ok: false,
      status: 0,
      latencyMs: Date.now() - start,
      message: err instanceof Error ? err.message : 'Network error',
    };
  }
}
