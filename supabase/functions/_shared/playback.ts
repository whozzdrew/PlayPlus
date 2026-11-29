/**
 * Playback resolution.
 *
 * Play+ only plays streams it is authorized to play. Providers implement a
 * tiny interface so licensed partners (e.g. a studio's signed-URL API, Mux,
 * Cloudflare Stream, your own CDN) can be added without touching the client.
 *
 * Deliberately NOT included: Filmpire's /watch wrapper and the third-party
 * embed hosts it frames. Those hosts are not rights holders, so embedding
 * them would not be "authorized playback" (see docs/FILMPIRE_INTEGRATION.md).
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

/** Streams registered in the `playback_sources` table (owned / licensed / CC content). */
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
      if (error) throw error;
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

export async function resolvePlayback(providers: PlaybackProvider[], req: PlaybackRequest): Promise<PlaybackSource[]> {
  const results = await Promise.allSettled(providers.map((p) => p.resolve(req)));
  return results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
}
