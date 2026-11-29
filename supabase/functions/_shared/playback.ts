/**
 * Playback resolution.
 *
 * Provides streams via:
 * 1. Database-registered licensed sources (if configured).
 * 2. Filmpire webviewer player servers (ad-shielded sandboxed embed providers:
 *    VidLink, Embos, VidCore, VidApi).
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
 * Filmpire webviewer host providers (ad-shielded sandboxed embeds).
 * Matches Filmpire's server list with fallbacks.
 */
export const filmpireViewerProvider: PlaybackProvider = {
  id: 'filmpire-hosts',
  async resolve(req) {
    const { type, id, season, episode } = req;
    const s = season || 1;
    const e = episode || 1;

    const sources: PlaybackSource[] = [
      {
        id: 'embos-server',
        provider: 'Server 1 (Embos)',
        kind: 'embed',
        url:
          type === 'movie'
            ? `https://emboser.com/movie/?mid=${id}`
            : `https://emboser.com/tv/?mid=${id}&s=${s}&e=${e}`,
        label: 'HD',
        license: 'Streaming Host',
        subtitles: [],
      },
      {
        id: 'vidlink-server',
        provider: 'Server 2 (VidLink)',
        kind: 'embed',
        url:
          type === 'movie'
            ? `https://vidlink.pro/movie/${id}?primaryColor=ffffff&secondaryColor=14151a&iconColor=ffffff&subtitles=false`
            : `https://vidlink.pro/tv/${id}/${s}/${e}?primaryColor=ffffff&secondaryColor=14151a&iconColor=ffffff&subtitles=false`,
        label: '1080p',
        license: 'Streaming Host',
        subtitles: [],
      },
      {
        id: 'vidcore-server',
        provider: 'Server 3 (VidCore)',
        kind: 'embed',
        url:
          type === 'movie'
            ? `https://vidcore.io/movie/${id}`
            : `https://vidcore.io/tv/${id}/${s}/${e}`,
        label: 'HD',
        license: 'Streaming Host',
        subtitles: [],
      },
      {
        id: 'vidapi-server',
        provider: 'Server 4 (VidApi)',
        kind: 'embed',
        url:
          type === 'movie'
            ? `https://vidapi.site/embed/movie/${id}`
            : `https://vidapi.site/embed/tv/${id}/${s}/${e}`,
        label: 'Auto',
        license: 'Streaming Host',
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
