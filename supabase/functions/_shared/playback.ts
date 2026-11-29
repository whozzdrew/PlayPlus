/**
 * Playback resolution.
 *
 * Provides streams via:
 * 1. Database-registered licensed sources (if configured).
 * 2. BingeAPI (https://bingeapi.com/docs/) — primary embed player (12 servers,
 *    up to 4K, 40+ subtitle languages, postMessage JS API, zero ads).
 * 3. Embed API Stream (https://watch.embed-api.stream/) — fallback embed player.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { MediaType, PlaybackSource } from './types.ts';

export interface PlaybackRequest {
  type: MediaType;
  id: number;
  season: number;
  episode: number;
  region: string;
}

export interface PlaybackProvider {
  readonly id: string;
  resolve(req: PlaybackRequest): Promise<PlaybackSource[]>;
}

/** Streams registered in the `playback_sources` table. */
export function licensedLibraryProvider(db: SupabaseClient): PlaybackProvider {
  return {
    id: 'licensed-library',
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
          provider: r.provider as string,
          kind: r.kind as PlaybackSource['kind'],
          url: r.url as string,
          label: r.label as string,
          license: r.license as string,
          subtitles: Array.isArray(r.subtitles) ? (r.subtitles as PlaybackSource['subtitles']) : [],
        }));
    },
  };
}

/**
 * Official BingeAPI + Embed API Stream playback providers.
 * Both resolve any TMDB/IMDb title on demand via documented iframe endpoints.
 */
export const bingeAndEmbedApiProvider: PlaybackProvider = {
  id: 'bingeapi-embed-api',
  async resolve(req) {
    const { type, id, season, episode } = req;
    const s = season || 1;
    const e = episode || 1;
    const bingeParams =
      'theme=dark&color=ffffff&autoplay=1&title=0&pause_overlay=0&right_click=0&servers=80,87,94,84,88,81,85,86,93,82,92,91';

    const sources: PlaybackSource[] = [
      {
        id: 'bingeapi-server',
        provider: 'Server 1 (BingeAPI)',
        kind: 'embed',
        url:
          type === 'movie'
            ? `https://bingeapi.st/embed/movie/${id}?${bingeParams}`
            : `https://bingeapi.st/embed/tv/${id}/${s}/${e}?${bingeParams}`,
        label: '4K / Auto',
        license: 'BingeAPI',
        subtitles: [],
      },
      {
        id: 'embed-api-stream-server',
        provider: 'Server 2 (Embed API Stream)',
        kind: 'embed',
        url:
          type === 'movie'
            ? `https://watch.embed-api.stream/embed/movie/${id}`
            : `https://watch.embed-api.stream/embed/tv/${id}/${s}/${e}`,
        label: 'HD / Auto',
        license: 'Embed API Stream',
        subtitles: [],
      },
    ];

    return sources;
  },
};

export async function resolvePlayback(providers: PlaybackProvider[], req: PlaybackRequest): Promise<PlaybackSource[]> {
  const results = await Promise.allSettled(providers.map((p) => p.resolve(req)));
  return results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
}
