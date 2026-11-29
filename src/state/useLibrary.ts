import type { MediaSummary, MediaType } from '@shared/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useAuth } from './AuthContext';

export interface LibraryEntry {
  media_type: MediaType;
  media_id: number;
  list: 'watchlist' | 'favorite';
  title: string;
  poster_path: string | null;
  backdrop_path: string | null;
  release_year: number | null;
  rating: number | null;
  added_at: string;
}

export interface ProgressEntry {
  media_type: MediaType;
  media_id: number;
  season: number;
  episode: number;
  position_seconds: number;
  duration_seconds: number;
  completed: boolean;
  title: string;
  episode_title: string | null;
  poster_path: string | null;
  backdrop_path: string | null;
  still_path: string | null;
  updated_at: string;
}

export interface Collection {
  id: string;
  name: string;
  description: string | null;
  items: {
    media_type: MediaType;
    media_id: number;
    title: string;
    poster_path: string | null;
    backdrop_path: string | null;
    release_year: number | null;
    rating: number | null;
    added_at: string;
  }[];
}

const LS_KEY = 'playplus:guest_library:v1';

interface GuestStore {
  library: LibraryEntry[];
  progress: ProgressEntry[];
  collections: Collection[];
}

function readGuest(): GuestStore {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) return JSON.parse(raw) as GuestStore;
  } catch {
    // ignore corrupt storage
  }
  return { library: [], progress: [], collections: [] };
}

function writeGuest(store: GuestStore) {
  localStorage.setItem(LS_KEY, JSON.stringify(store));
}

export function entryToSummary(e: {
  media_type: MediaType;
  media_id: number;
  title: string;
  poster_path: string | null;
  backdrop_path: string | null;
  release_year?: number | null;
  rating?: number | null;
}): MediaSummary {
  return {
    id: e.media_id,
    type: e.media_type,
    title: e.title,
    overview: '',
    posterPath: e.poster_path,
    backdropPath: e.backdrop_path,
    releaseDate: e.release_year ? `${e.release_year}-01-01` : null,
    year: e.release_year ?? null,
    rating: e.rating ?? null,
    voteCount: null,
    genreIds: [],
    originalLanguage: null,
  };
}

export function useLibrary() {
  const { activeProfile } = useAuth();
  const qc = useQueryClient();
  const profileId = activeProfile?.id ?? 'guest';

  const libraryQuery = useQuery({
    queryKey: ['library', profileId],
    queryFn: async (): Promise<LibraryEntry[]> => {
      if (supabase && activeProfile) {
        const { data, error } = await supabase
          .from('library_items')
          .select('*')
          .eq('profile_id', activeProfile.id)
          .order('added_at', { ascending: false });
        if (error) throw error;
        return (data ?? []) as LibraryEntry[];
      }
      return readGuest().library;
    },
  });

  const progressQuery = useQuery({
    queryKey: ['progress', profileId],
    queryFn: async (): Promise<ProgressEntry[]> => {
      if (supabase && activeProfile) {
        const { data, error } = await supabase
          .from('watch_progress')
          .select('*')
          .eq('profile_id', activeProfile.id)
          .order('updated_at', { ascending: false })
          .limit(60);
        if (error) throw error;
        return (data ?? []) as ProgressEntry[];
      }
      return readGuest().progress;
    },
  });

  const collectionsQuery = useQuery({
    queryKey: ['collections', profileId],
    queryFn: async (): Promise<Collection[]> => {
      if (supabase && activeProfile) {
        const { data, error } = await supabase
          .from('collections')
          .select('id, name, description, collection_items(*)')
          .eq('profile_id', activeProfile.id)
          .order('updated_at', { ascending: false });
        if (error) throw error;
        return (data ?? []).map((c) => ({
          id: c.id as string,
          name: c.name as string,
          description: (c.description as string | null) ?? null,
          items: ((c.collection_items as Collection['items']) ?? []).sort((a, b) => b.added_at.localeCompare(a.added_at)),
        }));
      }
      return readGuest().collections;
    },
  });

  const toggleList = useMutation({
    mutationFn: async ({ media, list }: { media: MediaSummary; list: 'watchlist' | 'favorite' }) => {
      const items = libraryQuery.data ?? [];
      const exists = items.some((i) => i.list === list && i.media_type === media.type && i.media_id === media.id);
      if (supabase && activeProfile) {
        if (exists) {
          const { error } = await supabase
            .from('library_items')
            .delete()
            .eq('profile_id', activeProfile.id)
            .eq('list', list)
            .eq('media_type', media.type)
            .eq('media_id', media.id);
          if (error) throw error;
        } else {
          const { error } = await supabase.from('library_items').upsert({
            profile_id: activeProfile.id,
            list,
            media_type: media.type,
            media_id: media.id,
            title: media.title,
            poster_path: media.posterPath,
            backdrop_path: media.backdropPath,
            release_year: media.year,
            rating: media.rating,
          });
          if (error) throw error;
        }
        return;
      }
      const store = readGuest();
      if (exists) {
        store.library = store.library.filter((i) => !(i.list === list && i.media_type === media.type && i.media_id === media.id));
      } else {
        store.library.unshift({
          media_type: media.type,
          media_id: media.id,
          list,
          title: media.title,
          poster_path: media.posterPath,
          backdrop_path: media.backdropPath,
          release_year: media.year,
          rating: media.rating,
          added_at: new Date().toISOString(),
        });
      }
      writeGuest(store);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['library', profileId] }),
  });

  const saveProgress = useMutation({
    mutationFn: async (entry: Omit<ProgressEntry, 'updated_at'>) => {
      if (supabase && activeProfile) {
        const { error } = await supabase.from('watch_progress').upsert({
          profile_id: activeProfile.id,
          ...entry,
        });
        if (error) throw error;
        return;
      }
      const store = readGuest();
      const filtered = store.progress.filter(
        (p) =>
          !(
            p.media_type === entry.media_type &&
            p.media_id === entry.media_id &&
            p.season === entry.season &&
            p.episode === entry.episode
          ),
      );
      filtered.unshift({ ...entry, updated_at: new Date().toISOString() });
      store.progress = filtered.slice(0, 60);
      writeGuest(store);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['progress', profileId] }),
  });

  const createCollection = useMutation({
    mutationFn: async ({ name, description }: { name: string; description?: string }) => {
      if (supabase && activeProfile) {
        const { error } = await supabase.from('collections').insert({
          profile_id: activeProfile.id,
          name: name.trim(),
          description: description?.trim() || null,
        });
        if (error) throw error;
        return;
      }
      const store = readGuest();
      store.collections.unshift({
        id: crypto.randomUUID(),
        name: name.trim(),
        description: description?.trim() || null,
        items: [],
      });
      writeGuest(store);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['collections', profileId] }),
  });

  const deleteCollection = useMutation({
    mutationFn: async (collectionId: string) => {
      if (supabase && activeProfile) {
        const { error } = await supabase.from('collections').delete().eq('id', collectionId);
        if (error) throw error;
        return;
      }
      const store = readGuest();
      store.collections = store.collections.filter((c) => c.id !== collectionId);
      writeGuest(store);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['collections', profileId] }),
  });

  const toggleCollectionItem = useMutation({
    mutationFn: async ({ collectionId, media }: { collectionId: string; media: MediaSummary }) => {
      const col = (collectionsQuery.data ?? []).find((c) => c.id === collectionId);
      const exists = col?.items.some((i) => i.media_type === media.type && i.media_id === media.id);
      if (supabase && activeProfile) {
        if (exists) {
          const { error } = await supabase
            .from('collection_items')
            .delete()
            .eq('collection_id', collectionId)
            .eq('media_type', media.type)
            .eq('media_id', media.id);
          if (error) throw error;
        } else {
          const { error } = await supabase.from('collection_items').upsert({
            collection_id: collectionId,
            media_type: media.type,
            media_id: media.id,
            title: media.title,
            poster_path: media.posterPath,
            backdrop_path: media.backdropPath,
            release_year: media.year,
            rating: media.rating,
          });
          if (error) throw error;
        }
        return;
      }
      const store = readGuest();
      store.collections = store.collections.map((c) => {
        if (c.id !== collectionId) return c;
        if (exists) {
          return { ...c, items: c.items.filter((i) => !(i.media_type === media.type && i.media_id === media.id)) };
        }
        return {
          ...c,
          items: [
            {
              media_type: media.type,
              media_id: media.id,
              title: media.title,
              poster_path: media.posterPath,
              backdrop_path: media.backdropPath,
              release_year: media.year,
              rating: media.rating,
              added_at: new Date().toISOString(),
            },
            ...c.items,
          ],
        };
      });
      writeGuest(store);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['collections', profileId] }),
  });

  const library = libraryQuery.data ?? [];
  const watchlist = library.filter((i) => i.list === 'watchlist');
  const favorites = library.filter((i) => i.list === 'favorite');
  const progress = progressQuery.data ?? [];

  // Continue watching: latest unfinished entry per title (> 30s)
  const continueWatchingMap = new Map<string, ProgressEntry>();
  for (const p of progress) {
    if (p.completed || p.position_seconds < 30) continue;
    const key = `${p.media_type}:${p.media_id}`;
    if (!continueWatchingMap.has(key)) continueWatchingMap.set(key, p);
  }
  const continueWatching = [...continueWatchingMap.values()];

  const isInList = (type: MediaType, id: number, list: 'watchlist' | 'favorite') =>
    library.some((i) => i.list === list && i.media_type === type && i.media_id === id);

  return {
    watchlist,
    favorites,
    progress,
    continueWatching,
    collections: collectionsQuery.data ?? [],
    isInList,
    toggleList,
    saveProgress,
    createCollection,
    deleteCollection,
    toggleCollectionItem,
  };
}
