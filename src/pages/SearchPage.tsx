import type { SearchMode } from '@shared/types';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { SearchIcon } from '@/components/Icons';
import { MediaCard } from '@/components/MediaCard';
import { api } from '@/lib/api';
import { useAuth } from '@/state/AuthContext';

export function SearchPage() {
  const { copy } = useAuth();
  const [params, setParams] = useSearchParams();
  const qParam = (params.get('q') ?? '').trim();
  const modeParam: SearchMode = params.get('mode') === 'keyword' ? 'keyword' : 'title';

  const [input, setInput] = useState(qParam);
  const [mode, setMode] = useState<SearchMode>(modeParam);

  useEffect(() => {
    setInput(qParam);
  }, [qParam]);

  const searchQuery = useInfiniteQuery({
    queryKey: ['search', qParam, modeParam],
    enabled: qParam.length >= 2,
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) => api.search(qParam, modeParam, pageParam, signal),
    getNextPageParam: (last) => (last.hasMore ? last.page + 1 : undefined),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (trimmed.length < 2) return;
    setParams({ q: trimmed, mode }, { replace: true });
  };

  const switchMode = (next: SearchMode) => {
    setMode(next);
    if (qParam.length >= 2) setParams({ q: qParam, mode: next }, { replace: true });
  };

  const results = searchQuery.data?.pages.flatMap((p) => p.results) ?? [];

  return (
    <div className="pp-page-pad">
      <div className="pp-page-header">
        <h1 className="pp-page-title">{copy.nav.search}</h1>
        <div className="pp-segmented" role="tablist">
          <button
            type="button"
            className={`pp-seg-btn ${mode === 'title' ? 'is-active' : ''}`}
            onClick={() => switchMode('title')}
          >
            {copy.search.titleMode}
          </button>
          <button
            type="button"
            className={`pp-seg-btn ${mode === 'keyword' ? 'is-active' : ''}`}
            onClick={() => switchMode('keyword')}
          >
            {copy.search.keywordMode}
          </button>
        </div>
      </div>

      <form onSubmit={submit} style={{ display: 'flex', gap: 10, maxWidth: 640, marginBottom: 28 }}>
        <div style={{ position: 'relative', flex: 1 }}>
          <SearchIcon
            style={{
              position: 'absolute',
              left: 14,
              top: '50%',
              transform: 'translateY(-50%)',
              color: 'var(--text-muted)',
            }}
          />
          <input
            type="search"
            className="pp-input"
            style={{ paddingLeft: 42 }}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={mode === 'title' ? copy.search.placeholder : 'sci-fi, superhero, noir…'}
          />
        </div>
        <button type="submit" className="pp-btn-primary" disabled={input.trim().length < 2}>
          {copy.nav.search}
        </button>
      </form>

      {qParam.length < 2 ? (
        <div className="pp-empty">{copy.search.hint}</div>
      ) : searchQuery.isLoading ? (
        <div className="pp-grid">
          {Array.from({ length: 12 }).map((_, i) => (
            <div key={i} className="pp-skeleton" style={{ aspectRatio: '2 / 3' }} />
          ))}
        </div>
      ) : results.length === 0 ? (
        <div className="pp-empty">
          {copy.search.empty}: “{qParam}”
        </div>
      ) : (
        <>
          <div className="pp-grid">
            {results.map((m) => (
              <MediaCard key={`${m.type}-${m.id}`} media={m} />
            ))}
          </div>
          {searchQuery.hasNextPage && (
            <div style={{ display: 'flex', justifyContent: 'center', marginTop: 32 }}>
              <button
                type="button"
                className="pp-btn-secondary"
                disabled={searchQuery.isFetchingNextPage}
                onClick={() => searchQuery.fetchNextPage()}
              >
                {searchQuery.isFetchingNextPage ? '…' : copy.actions.loadMore}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
