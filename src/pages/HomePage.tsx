import { useQuery } from '@tanstack/react-query';
import { HeroShowcase } from '@/components/HeroShowcase';
import { MediaCard } from '@/components/MediaCard';
import { MediaRow } from '@/components/MediaRow';
import { api } from '@/lib/api';
import { useAuth } from '@/state/AuthContext';
import { entryToSummary, useLibrary } from '@/state/useLibrary';

const ROW_LINKS: Record<string, string> = {
  trending_movies: '/movies',
  popular_movies: '/movies',
  top_rated_movies: '/movies?sort=top_rated',
  trending_tv: '/series',
  popular_tv: '/series',
  top_rated_tv: '/series?sort=top_rated',
};

export function HomePage() {
  const { copy } = useAuth();
  const { continueWatching } = useLibrary();

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['home'],
    queryFn: api.home,
    staleTime: 5 * 60 * 1000,
    refetchInterval: 10 * 60 * 1000,
  });

  if (isLoading) {
    return (
      <div>
        <div className="pp-skeleton" style={{ height: '62vh', borderRadius: 0 }} />
        <div className="pp-section" style={{ marginTop: 24 }}>
          <div className="pp-skeleton" style={{ width: 200, height: 24, marginBottom: 16 }} />
          <div style={{ display: 'flex', gap: 14, overflow: 'hidden' }}>
            {Array.from({ length: 7 }).map((_, i) => (
              <div key={i} className="pp-skeleton" style={{ flex: '0 0 156px', aspectRatio: '2 / 3' }} />
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div className="pp-page-pad">
        <div className="pp-empty">
          <p style={{ marginBottom: 16 }}>No se pudo cargar el catálogo en este momento.</p>
          <button type="button" className="pp-btn-primary" onClick={() => refetch()}>
            Reintentar
          </button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <HeroShowcase items={data.featured} />

      {continueWatching.length > 0 && (
        <section className="pp-section">
          <div className="pp-section-head">
            <h2 className="pp-section-title">{copy.rows.continue_watching}</h2>
          </div>
          <div className="pp-rail-scroll">
            {continueWatching.map((item) => {
              const pct = item.duration_seconds > 0 ? (item.position_seconds / item.duration_seconds) * 100 : 0;
              const sub = item.media_type === 'tv' ? `S${item.season} E${item.episode}` : undefined;
              return (
                <MediaCard
                  key={`cw-${item.media_type}-${item.media_id}`}
                  media={entryToSummary(item)}
                  wide
                  subtitle={sub}
                  progressPct={pct}
                />
              );
            })}
          </div>
        </section>
      )}

      {data.rows.map((row) => (
        <MediaRow
          key={row.key}
          title={copy.rows[row.key] ?? row.key}
          items={row.items}
          seeAllTo={ROW_LINKS[row.key]}
        />
      ))}
    </div>
  );
}
