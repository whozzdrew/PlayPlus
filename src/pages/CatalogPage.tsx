import { GENRE_LABELS } from '@shared/filters';
import type { MediaType } from '@shared/types';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import { MediaCard } from '@/components/MediaCard';
import { api } from '@/lib/api';
import { useAuth } from '@/state/AuthContext';

export function CatalogPage({ type }: { type: MediaType }) {
  const { copy, lang } = useAuth();
  const [params, setParams] = useSearchParams();

  const sort = params.get('sort') === 'top_rated' ? 'top_rated' : 'popular';
  const genre = params.get('genre') ?? '';
  const years = params.get('years') ?? '';
  const year = params.get('year') ?? '';
  const language = params.get('language') ?? '';
  const provider = params.get('provider') ?? '';

  const configQuery = useQuery({
    queryKey: ['config'],
    queryFn: api.config,
    staleTime: 30 * 60 * 1000,
  });

  const browseQuery = useInfiniteQuery({
    queryKey: ['browse', type, sort, genre, years, year, language, provider],
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      api.browse({
        type,
        sort,
        genre: genre || undefined,
        years: year ? undefined : years || undefined,
        year: year ? Number(year) : undefined,
        language: language || undefined,
        provider: provider || undefined,
        page: pageParam,
      }),
    getNextPageParam: (last) => (last.hasMore ? last.page + 1 : undefined),
  });

  const updateFilter = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key === 'year' && value) next.delete('years');
    if (key === 'years' && value) next.delete('year');
    setParams(next, { replace: true });
  };

  const filters = configQuery.data?.filters;
  const genreOptions = type === 'tv' ? filters?.tv.genres ?? [] : filters?.movie.genres ?? [];
  const items = browseQuery.data?.pages.flatMap((p) => p.results) ?? [];
  const exactYearSupported = configQuery.data?.capabilities.exactYearFilter ?? false;

  return (
    <div className="pp-page-pad">
      <div className="pp-page-header">
        <h1 className="pp-page-title">{type === 'tv' ? copy.nav.series : copy.nav.movies}</h1>
        <div className="pp-segmented" role="tablist">
          <button
            type="button"
            className={`pp-seg-btn ${sort === 'popular' ? 'is-active' : ''}`}
            onClick={() => updateFilter('sort', 'popular')}
          >
            {copy.filters.popular}
          </button>
          <button
            type="button"
            className={`pp-seg-btn ${sort === 'top_rated' ? 'is-active' : ''}`}
            onClick={() => updateFilter('sort', 'top_rated')}
          >
            {copy.filters.topRated}
          </button>
        </div>
      </div>

      <div className="pp-filters-bar">
        <select
          className="pp-select"
          aria-label={copy.filters.allGenres}
          value={genre}
          onChange={(e) => updateFilter('genre', e.target.value)}
        >
          <option value="">{copy.filters.allGenres}</option>
          {genreOptions.map((g) => (
            <option key={g.value} value={g.value}>
              {GENRE_LABELS[Number(g.value)]?.[lang] ?? g.label}
            </option>
          ))}
        </select>

        <select
          className="pp-select"
          aria-label={copy.filters.allYears}
          value={years}
          onChange={(e) => updateFilter('years', e.target.value)}
        >
          <option value="">{copy.filters.allYears}</option>
          {(filters?.years ?? []).map((y) => (
            <option key={y.value} value={y.value}>
              {y.label}
            </option>
          ))}
        </select>

        {exactYearSupported && (
          <input
            type="number"
            min={1920}
            max={2030}
            placeholder={copy.filters.exactYear}
            value={year}
            onChange={(e) => updateFilter('year', e.target.value)}
            className="pp-select"
            style={{ width: 120 }}
          />
        )}

        <select
          className="pp-select"
          aria-label={copy.filters.allLanguages}
          value={language}
          onChange={(e) => updateFilter('language', e.target.value)}
        >
          <option value="">{copy.filters.allLanguages}</option>
          {(filters?.languages ?? []).map((l) => (
            <option key={l.value} value={l.value}>
              {l.label.toUpperCase()}
            </option>
          ))}
        </select>

        <select
          className="pp-select"
          aria-label={copy.filters.allProviders}
          value={provider}
          onChange={(e) => updateFilter('provider', e.target.value)}
        >
          <option value="">{copy.filters.allProviders}</option>
          {(filters?.providers ?? []).map((p) => (
            <option key={p.value} value={p.value}>
              {p.label}
            </option>
          ))}
        </select>
      </div>

      {browseQuery.isLoading ? (
        <div className="pp-grid">
          {Array.from({ length: 18 }).map((_, i) => (
            <div key={i} className="pp-skeleton" style={{ aspectRatio: '2 / 3' }} />
          ))}
        </div>
      ) : browseQuery.isError ? (
        <div className="pp-empty">
          <p>{(browseQuery.error as Error)?.message ?? 'Error al cargar el catálogo'}</p>
        </div>
      ) : items.length === 0 ? (
        <div className="pp-empty">{copy.search.empty}</div>
      ) : (
        <>
          <div className="pp-grid">
            {items.map((m) => (
              <MediaCard key={`${m.type}-${m.id}`} media={m} />
            ))}
          </div>
          {browseQuery.hasNextPage && (
            <div style={{ display: 'flex', justifyContent: 'center', marginTop: 32 }}>
              <button
                type="button"
                className="pp-btn-secondary"
                disabled={browseQuery.isFetchingNextPage}
                onClick={() => browseQuery.fetchNextPage()}
              >
                {browseQuery.isFetchingNextPage ? '…' : copy.actions.loadMore}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
