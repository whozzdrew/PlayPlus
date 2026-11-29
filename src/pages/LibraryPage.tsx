import { useState, type FormEvent } from 'react';
import { TrashIcon } from '@/components/Icons';
import { MediaCard } from '@/components/MediaCard';
import { useAuth } from '@/state/AuthContext';
import { entryToSummary, useLibrary } from '@/state/useLibrary';

type Tab = 'watchlist' | 'favorites' | 'history' | 'collections';

export function LibraryPage() {
  const { copy, user, configured } = useAuth();
  const { watchlist, favorites, progress, collections, createCollection, deleteCollection } = useLibrary();

  const [tab, setTab] = useState<Tab>('watchlist');
  const [newColName, setNewColName] = useState('');

  const handleCreateCollection = async (e: FormEvent) => {
    e.preventDefault();
    if (!newColName.trim()) return;
    await createCollection.mutateAsync({ name: newColName.trim() });
    setNewColName('');
  };

  return (
    <div className="pp-page-pad">
      <div className="pp-page-header">
        <div>
          <h1 className="pp-page-title">{copy.library.title}</h1>
          {configured && !user && (
            <p style={{ margin: '6px 0 0', fontSize: 13.5, color: 'var(--text-secondary)' }}>
              {copy.library.signInPrompt}
            </p>
          )}
        </div>
      </div>

      <div className="pp-segmented" style={{ marginBottom: 24, flexWrap: 'wrap' }}>
        {(['watchlist', 'favorites', 'history', 'collections'] as const).map((t) => (
          <button
            key={t}
            type="button"
            className={`pp-seg-btn ${tab === t ? 'is-active' : ''}`}
            onClick={() => setTab(t)}
          >
            {copy.library[t]}
          </button>
        ))}
      </div>

      {tab === 'watchlist' && (
        watchlist.length ? (
          <div className="pp-grid">
            {watchlist.map((i) => (
              <MediaCard key={`w-${i.media_type}-${i.media_id}`} media={entryToSummary(i)} />
            ))}
          </div>
        ) : (
          <div className="pp-empty">{copy.library.emptyWatchlist}</div>
        )
      )}

      {tab === 'favorites' && (
        favorites.length ? (
          <div className="pp-grid">
            {favorites.map((i) => (
              <MediaCard key={`f-${i.media_type}-${i.media_id}`} media={entryToSummary(i)} />
            ))}
          </div>
        ) : (
          <div className="pp-empty">{copy.library.emptyFavorites}</div>
        )
      )}

      {tab === 'history' && (
        progress.length ? (
          <div className="pp-grid">
            {progress.map((p) => {
              const pct = p.duration_seconds > 0 ? (p.position_seconds / p.duration_seconds) * 100 : 0;
              return (
                <MediaCard
                  key={`h-${p.media_type}-${p.media_id}-${p.season}-${p.episode}`}
                  media={entryToSummary(p)}
                  subtitle={p.media_type === 'tv' ? `S${p.season} E${p.episode}` : undefined}
                  progressPct={pct}
                />
              );
            })}
          </div>
        ) : (
          <div className="pp-empty">{copy.library.emptyHistory}</div>
        )
      )}

      {tab === 'collections' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
          <form onSubmit={handleCreateCollection} style={{ display: 'flex', gap: 10, maxWidth: 460 }}>
            <input
              type="text"
              className="pp-input"
              placeholder={copy.library.collectionName}
              value={newColName}
              onChange={(e) => setNewColName(e.target.value)}
            />
            <button type="submit" className="pp-btn-primary" disabled={!newColName.trim() || createCollection.isPending}>
              {copy.library.newCollection}
            </button>
          </form>

          {collections.length === 0 ? (
            <div className="pp-empty">{copy.library.emptyCollections}</div>
          ) : (
            collections.map((col) => (
              <div key={col.id} className="pp-panel">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
                  <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>{col.name}</h2>
                  <button
                    type="button"
                    className="pp-icon-btn"
                    onClick={() => deleteCollection.mutate(col.id)}
                    aria-label={copy.actions.delete}
                  >
                    <TrashIcon />
                  </button>
                </div>
                {col.items.length === 0 ? (
                  <p style={{ margin: 0, fontSize: 13.5, color: 'var(--text-muted)' }}>{copy.library.emptyWatchlist}</p>
                ) : (
                  <div className="pp-grid">
                    {col.items.map((item) => (
                      <MediaCard key={`${col.id}-${item.media_type}-${item.media_id}`} media={entryToSummary(item)} />
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
