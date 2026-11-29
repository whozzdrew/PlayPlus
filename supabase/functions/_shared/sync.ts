/**
 * Filmpire → Play+ catalog synchronization.
 *
 * Pulls Filmpire's curated lanes (home) and the first pages of its popular /
 * top-rated listings, upserts them into `catalog_titles`, and detects new or
 * changed titles via a content hash. Each lane is materialized into
 * `catalog_lists` so the home feed can be served from Postgres.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { browse, fetchHome } from './filmpire.ts';
import type { FeedRow, MediaSummary } from './types.ts';

export interface SyncResult {
  runId: number | null;
  titlesSeen: number;
  titlesNew: number;
  titlesUpdated: number;
  lists: Record<string, number>;
}

async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function contentFingerprint(m: MediaSummary): string {
  return JSON.stringify([m.title, m.overview, m.posterPath, m.backdropPath, m.releaseDate, m.rating, m.genreIds]);
}

export async function collectCatalog(pagesPerListing = 2): Promise<{ hero: MediaSummary[]; rows: FeedRow[] }> {
  const home = await fetchHome();
  const rows: FeedRow[] = [...home.rows];
  const listings: [string, 'movie' | 'tv', 'popular' | 'top_rated'][] = [
    ['catalog_popular_movies', 'movie', 'popular'],
    ['catalog_top_rated_movies', 'movie', 'top_rated'],
    ['catalog_popular_tv', 'tv', 'popular'],
    ['catalog_top_rated_tv', 'tv', 'top_rated'],
  ];
  for (const [key, type, sort] of listings) {
    const items: MediaSummary[] = [];
    for (let page = 1; page <= pagesPerListing; page++) {
      const res = await browse({ type, sort, page });
      items.push(...res.results);
      if (!res.hasMore) break;
    }
    rows.push({ key, type, items });
  }
  if (home.hero.length) rows.unshift({ key: 'hero', type: 'mixed', items: home.hero });
  return { hero: home.hero, rows };
}

export async function runCatalogSync(db: SupabaseClient, pagesPerListing = 2): Promise<SyncResult> {
  const { data: run } = await db.from('catalog_sync_runs').insert({}).select('id').single();
  const runId = (run?.id as number | undefined) ?? null;
  try {
    const { rows } = await collectCatalog(pagesPerListing);
    const unique = new Map<string, MediaSummary>();
    for (const row of rows) for (const m of row.items) unique.set(`${m.type}:${m.id}`, m);
    const titles = [...unique.values()];

    // Existing hashes for change detection (chunked to keep URLs short).
    const existing = new Map<string, string>();
    for (const type of ['movie', 'tv'] as const) {
      const ids = titles.filter((t) => t.type === type).map((t) => t.id);
      for (let i = 0; i < ids.length; i += 200) {
        const { data, error } = await db
          .from('catalog_titles')
          .select('media_type, media_id, content_hash')
          .eq('media_type', type)
          .in('media_id', ids.slice(i, i + 200));
        if (error) throw error;
        for (const r of data ?? []) existing.set(`${r.media_type}:${r.media_id}`, r.content_hash as string);
      }
    }

    const now = new Date().toISOString();
    let titlesNew = 0;
    let titlesUpdated = 0;
    const upserts = [];
    const touches: { type: string; ids: number[] }[] = [
      { type: 'movie', ids: [] },
      { type: 'tv', ids: [] },
    ];
    for (const t of titles) {
      const hash = await sha256(contentFingerprint(t));
      const prev = existing.get(`${t.type}:${t.id}`);
      if (prev === hash) {
        touches[t.type === 'movie' ? 0 : 1].ids.push(t.id);
        continue;
      }
      if (prev === undefined) titlesNew++;
      else titlesUpdated++;
      upserts.push({
        media_type: t.type,
        media_id: t.id,
        source: 'filmpire',
        title: t.title,
        overview: t.overview,
        poster_path: t.posterPath,
        backdrop_path: t.backdropPath,
        release_date: t.releaseDate && /^\d{4}-\d{2}-\d{2}$/.test(t.releaseDate) ? t.releaseDate : null,
        rating: t.rating,
        genre_ids: t.genreIds,
        original_language: t.originalLanguage,
        content_hash: hash,
        updated_at: now,
        last_seen_at: now,
      });
    }
    for (let i = 0; i < upserts.length; i += 200) {
      const { error } = await db.from('catalog_titles').upsert(upserts.slice(i, i + 200), { onConflict: 'media_type,media_id' });
      if (error) throw error;
    }
    for (const { type, ids } of touches) {
      for (let i = 0; i < ids.length; i += 200) {
        await db.from('catalog_titles').update({ last_seen_at: now }).eq('media_type', type).in('media_id', ids.slice(i, i + 200));
      }
    }

    const lists: Record<string, number> = {};
    for (const row of rows) {
      const { error: delErr } = await db.from('catalog_lists').delete().eq('list_key', row.key);
      if (delErr) throw delErr;
      const entries = row.items.slice(0, 60).map((m, position) => ({
        list_key: row.key,
        position,
        media_type: m.type,
        media_id: m.id,
        synced_at: now,
      }));
      if (entries.length) {
        const { error } = await db.from('catalog_lists').insert(entries);
        if (error) throw error;
      }
      lists[row.key] = entries.length;
    }

    const result = { runId, titlesSeen: titles.length, titlesNew, titlesUpdated, lists };
    if (runId !== null) {
      await db
        .from('catalog_sync_runs')
        .update({ status: 'succeeded', finished_at: new Date().toISOString(), titles_seen: titles.length, titles_new: titlesNew, titles_updated: titlesUpdated })
        .eq('id', runId);
    }
    // Opportunistic cache cleanup.
    await db.from('api_cache').delete().lt('expires_at', now);
    return result;
  } catch (err) {
    if (runId !== null) {
      await db
        .from('catalog_sync_runs')
        .update({ status: 'failed', finished_at: new Date().toISOString(), error: String((err as Error)?.message ?? err).slice(0, 1000) })
        .eq('id', runId);
    }
    throw err;
  }
}

interface CatalogRow {
  list_key: string;
  position: number;
  synced_at: string;
  catalog_titles: {
    media_type: 'movie' | 'tv';
    media_id: number;
    title: string;
    overview: string;
    poster_path: string | null;
    backdrop_path: string | null;
    release_date: string | null;
    rating: number | null;
    genre_ids: number[];
    original_language: string | null;
  } | null;
}

export function rowToSummary(t: NonNullable<CatalogRow['catalog_titles']>): MediaSummary {
  return {
    id: t.media_id,
    type: t.media_type,
    title: t.title,
    overview: t.overview,
    posterPath: t.poster_path,
    backdropPath: t.backdrop_path,
    releaseDate: t.release_date,
    year: t.release_date ? Number(t.release_date.slice(0, 4)) : null,
    rating: t.rating !== null ? Number(t.rating) : null,
    voteCount: null,
    genreIds: t.genre_ids ?? [],
    originalLanguage: t.original_language,
  };
}

/** Reads synced lanes from Postgres. Returns null if no fresh sync exists. */
export async function readSyncedLists(db: SupabaseClient, maxAgeHours = 12): Promise<{ lists: Map<string, MediaSummary[]>; syncedAt: string } | null> {
  const since = new Date(Date.now() - maxAgeHours * 3600_000).toISOString();
  const { data, error } = await db
    .from('catalog_lists')
    .select('list_key, position, synced_at, catalog_titles(media_type, media_id, title, overview, poster_path, backdrop_path, release_date, rating, genre_ids, original_language)')
    .gt('synced_at', since)
    .order('list_key')
    .order('position');
  if (error || !data?.length) return null;
  const lists = new Map<string, MediaSummary[]>();
  let syncedAt = '';
  for (const r of data as unknown as CatalogRow[]) {
    if (!r.catalog_titles) continue;
    if (r.synced_at > syncedAt) syncedAt = r.synced_at;
    const arr = lists.get(r.list_key) ?? [];
    arr.push(rowToSummary(r.catalog_titles));
    lists.set(r.list_key, arr);
  }
  return { lists, syncedAt };
}

/** Titles that first appeared in Filmpire's catalog recently (new-title detection). */
export async function readNewArrivals(db: SupabaseClient, days = 14, limit = 30): Promise<MediaSummary[]> {
  const { data: firstRun } = await db.from('catalog_sync_runs').select('started_at').eq('status', 'succeeded').order('id').limit(1).maybeSingle();
  const since = new Date(Date.now() - days * 86400_000).toISOString();
  // Exclude the initial import so "new" really means new since Play+ started tracking.
  const after = firstRun?.started_at && firstRun.started_at > since ? new Date(new Date(firstRun.started_at).getTime() + 10 * 60_000).toISOString() : since;
  const { data, error } = await db
    .from('catalog_titles')
    .select('media_type, media_id, title, overview, poster_path, backdrop_path, release_date, rating, genre_ids, original_language')
    .gt('first_seen_at', after)
    .order('first_seen_at', { ascending: false })
    .limit(limit);
  if (error || !data) return [];
  return data.map((t) => rowToSummary(t as NonNullable<CatalogRow['catalog_titles']>));
}
