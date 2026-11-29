import { GENRE_LABELS } from '@shared/filters';
import type { Episode, MediaType } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import {
  ArrowLeftIcon,
  CheckIcon,
  HeartIcon,
  PlayIcon,
  PlusIcon,
  StarIcon,
} from '@/components/Icons';
import { MediaRow } from '@/components/MediaRow';
import { VideoPlayerModal } from '@/components/VideoPlayerModal';
import { api } from '@/lib/api';
import { backdropUrl, formatRuntime, profileUrl } from '@/lib/media';
import { useAuth } from '@/state/AuthContext';
import { useLibrary } from '@/state/useLibrary';

export function TitleDetailPage() {
  const { type: rawType, id: rawId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { copy, lang, region } = useAuth();
  const { isInList, toggleList, progress, collections, toggleCollectionItem } = useLibrary();

  const type: MediaType = rawType === 'tv' ? 'tv' : 'movie';
  const id = Number(rawId);

  const detailQuery = useQuery({
    queryKey: ['detail', type, id, lang],
    enabled: Number.isInteger(id) && id > 0,
    queryFn: () => api.detail(type, id, lang),
  });

  const detail = detailQuery.data;

  // Seasons for TV
  const defaultSeason = detail?.initialSeason?.seasonNumber ?? detail?.seasons.find((s) => s.seasonNumber > 0)?.seasonNumber ?? 1;
  const [selectedSeason, setSelectedSeason] = useState<number>(1);
  useEffect(() => {
    if (detail?.type === 'tv') setSelectedSeason(defaultSeason);
  }, [detail?.id, detail?.type, defaultSeason]);

  const seasonQuery = useQuery({
    queryKey: ['season', id, selectedSeason],
    enabled: Boolean(detail && detail.type === 'tv'),
    queryFn: () => api.season(id, selectedSeason),
    initialData: () => (detail?.initialSeason?.seasonNumber === selectedSeason ? detail.initialSeason : undefined),
  });

  // Regional availability (only when server has TMDB configured)
  const configQuery = useQuery({ queryKey: ['config'], queryFn: api.config, staleTime: 30 * 60 * 1000 });
  const availQuery = useQuery({
    queryKey: ['availability', type, id, region],
    enabled: Boolean(detail && configQuery.data?.capabilities.watchAvailability),
    queryFn: () => api.availability(type, id, region),
  });

  // Player modal state
  const [playerTarget, setPlayerTarget] = useState<{
    mode: 'stream' | 'trailer';
    season: number;
    episode: number;
    episodeTitle: string | null;
    stillPath: string | null;
  } | null>(null);

  useEffect(() => {
    if (searchParams.get('play') === '1' && detail && !playerTarget) {
      const saved = progress.find((p) => p.media_type === type && p.media_id === id && !p.completed);
      setPlayerTarget({
        mode: 'stream',
        season: type === 'tv' ? saved?.season || defaultSeason : 0,
        episode: type === 'tv' ? saved?.episode || 1 : 0,
        episodeTitle: saved?.episode_title ?? null,
        stillPath: saved?.still_path ?? null,
      });
      const next = new URLSearchParams(searchParams);
      next.delete('play');
      setSearchParams(next, { replace: true });
    }
  }, [defaultSeason, detail, id, playerTarget, progress, searchParams, setSearchParams, type]);

  const playbackQuery = useQuery({
    queryKey: ['playback', type, id, playerTarget?.season ?? 0, playerTarget?.episode ?? 0, region],
    enabled: Boolean(playerTarget),
    queryFn: () =>
      api.playback(type, id, {
        season: playerTarget?.season,
        episode: playerTarget?.episode,
        region,
      }),
  });

  const [collectionMenuOpen, setCollectionMenuOpen] = useState(false);

  if (detailQuery.isLoading) {
    return <div className="pp-skeleton" style={{ height: '70vh', borderRadius: 0 }} />;
  }

  if (detailQuery.isError || !detail) {
    return (
      <div className="pp-page-pad">
        <div className="pp-empty">
          <p>{(detailQuery.error as Error)?.message ?? 'Título no encontrado'}</p>
          <button type="button" className="pp-btn-secondary" style={{ marginTop: 14 }} onClick={() => navigate(-1)}>
            <ArrowLeftIcon /> Volver
          </button>
        </div>
      </div>
    );
  }

  const bg = backdropUrl(detail.backdropPath, 'original');
  const inWatchlist = isInList(detail.type, detail.id, 'watchlist');
  const isFavorite = isInList(detail.type, detail.id, 'favorite');
  const resumeEntry = progress.find((p) => p.media_type === detail.type && p.media_id === detail.id && !p.completed && p.position_seconds > 30);

  const openPlay = (ep?: Episode) => {
    setPlayerTarget({
      mode: 'stream',
      season: detail.type === 'tv' ? ep?.seasonNumber ?? resumeEntry?.season ?? selectedSeason : 0,
      episode: detail.type === 'tv' ? ep?.episodeNumber ?? resumeEntry?.episode ?? 1 : 0,
      episodeTitle: ep?.name ?? resumeEntry?.episode_title ?? null,
      stillPath: ep?.stillPath ?? resumeEntry?.still_path ?? null,
    });
  };

  const openTrailer = () => {
    setPlayerTarget({ mode: 'trailer', season: 0, episode: 0, episodeTitle: null, stillPath: null });
  };

  const providers = availQuery.data;
  const hasAnyProvider =
    providers &&
    (providers.flatrate.length || providers.free.length || providers.ads.length || providers.rent.length || providers.buy.length);

  return (
    <div>
      {/* Cinematic Hero Header */}
      <section className="pp-hero" style={{ minHeight: 540 }}>
        {bg && <div className="pp-hero-backdrop" style={{ backgroundImage: `url("${bg}")` }} />}
        <div className="pp-hero-scrim" />

        <div className="pp-hero-content">
          <div className="pp-hero-copy" style={{ maxWidth: 680 }}>
            <button
              type="button"
              onClick={() => navigate(-1)}
              className="pp-btn-secondary pp-btn-sm"
              style={{ marginBottom: 18 }}
            >
              <ArrowLeftIcon />
              <span>{copy.nav[detail.type === 'tv' ? 'series' : 'movies']}</span>
            </button>

            {detail.logoPath ? (
              <img
                src={`https://image.tmdb.org/t/p/w500${detail.logoPath}`}
                alt={detail.title}
                style={{ maxHeight: 88, maxWidth: '80%', objectFit: 'contain', marginBottom: 16 }}
              />
            ) : (
              <h1 className="pp-hero-title">{detail.title}</h1>
            )}

            {detail.tagline && (
              <p style={{ margin: '0 0 10px', fontSize: 15, fontWeight: 500, color: 'var(--text-silver)' }}>
                {detail.tagline}
              </p>
            )}

            <div className="pp-hero-meta">
              {detail.rating && (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontWeight: 600 }}>
                  <StarIcon style={{ color: 'var(--accent-rating)' }} />
                  {detail.rating.toFixed(1)}/10
                </span>
              )}
              {detail.year && (
                <>
                  <span className="pp-meta-sep">•</span>
                  <span>{detail.year}</span>
                </>
              )}
              {formatRuntime(detail.runtime) && (
                <>
                  <span className="pp-meta-sep">•</span>
                  <span>{formatRuntime(detail.runtime)}</span>
                </>
              )}
              {detail.numberOfSeasons && (
                <>
                  <span className="pp-meta-sep">•</span>
                  <span>
                    {detail.numberOfSeasons} {copy.media.seasons}
                  </span>
                </>
              )}
              {detail.genres.slice(0, 3).map((g) => (
                <span key={g.id} className="pp-badge">
                  {GENRE_LABELS[g.id]?.[lang] ?? g.name}
                </span>
              ))}
            </div>

            {detail.overview && (
              <p className="pp-hero-overview" style={{ WebkitLineClamp: 5 }}>
                {detail.overview}
              </p>
            )}

            <div className="pp-hero-actions" style={{ position: 'relative' }}>
              <button type="button" className="pp-btn-primary" onClick={() => openPlay()}>
                <PlayIcon />
                <span>{resumeEntry ? copy.actions.resume : copy.actions.play}</span>
              </button>

              {detail.videos.length > 0 && (
                <button type="button" className="pp-btn-secondary" onClick={openTrailer}>
                  <span>{copy.actions.trailer}</span>
                </button>
              )}

              <button
                type="button"
                className={`pp-btn-secondary ${inWatchlist ? 'is-active' : ''}`}
                onClick={() => toggleList.mutate({ media: detail, list: 'watchlist' })}
              >
                {inWatchlist ? <CheckIcon /> : <PlusIcon />}
                <span>{inWatchlist ? copy.actions.inList : copy.actions.addToList}</span>
              </button>

              <button
                type="button"
                className={`pp-btn-secondary ${isFavorite ? 'is-active' : ''}`}
                onClick={() => toggleList.mutate({ media: detail, list: 'favorite' })}
                aria-label={copy.actions.favorite}
              >
                <HeartIcon filled={isFavorite} />
              </button>

              {collections.length > 0 && (
                <div style={{ position: 'relative' }}>
                  <button
                    type="button"
                    className="pp-btn-secondary"
                    onClick={() => setCollectionMenuOpen((o) => !o)}
                  >
                    + {copy.library.collections}
                  </button>
                  {collectionMenuOpen && (
                    <div
                      className="pp-panel"
                      style={{
                        position: 'absolute',
                        left: 0,
                        bottom: 'calc(100% + 8px)',
                        minWidth: 220,
                        padding: 8,
                        zIndex: 30,
                      }}
                    >
                      {collections.map((c) => {
                        const inside = c.items.some((i) => i.media_type === detail.type && i.media_id === detail.id);
                        return (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => toggleCollectionItem.mutate({ collectionId: c.id, media: detail })}
                            style={{
                              width: '100%',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              padding: '8px 10px',
                              borderRadius: 8,
                              fontSize: 13,
                              textAlign: 'left',
                            }}
                          >
                            <span>{c.name}</span>
                            {inside && <CheckIcon />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Episodes (TV Series) */}
      {detail.type === 'tv' && detail.seasons.length > 0 && (
        <section className="pp-section">
          <div className="pp-section-head">
            <h2 className="pp-section-title">{copy.media.episodes}</h2>
            <select
              className="pp-select"
              value={selectedSeason}
              onChange={(e) => setSelectedSeason(Number(e.target.value))}
              aria-label={copy.media.season}
            >
              {detail.seasons.map((s) => (
                <option key={s.seasonNumber} value={s.seasonNumber}>
                  {s.name} ({s.episodeCount})
                </option>
              ))}
            </select>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 14 }}>
            {(seasonQuery.data?.episodes ?? []).map((ep) => {
              const epProg = progress.find(
                (p) => p.media_type === 'tv' && p.media_id === detail.id && p.season === ep.seasonNumber && p.episode === ep.episodeNumber,
              );
              const pct = epProg && epProg.duration_seconds > 0 ? (epProg.position_seconds / epProg.duration_seconds) * 100 : 0;
              return (
                <button
                  key={ep.id}
                  type="button"
                  onClick={() => openPlay(ep)}
                  className="pp-panel"
                  style={{ padding: 0, overflow: 'hidden', textAlign: 'left', display: 'flex', flexDirection: 'column' }}
                >
                  <div style={{ position: 'relative', aspectRatio: '16 / 9', background: '#090a0d', width: '100%' }}>
                    {ep.stillPath && (
                      <img
                        src={backdropUrl(ep.stillPath, 'w780') ?? ''}
                        alt={ep.name}
                        loading="lazy"
                        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                      />
                    )}
                    {pct > 0 && (
                      <div className="pp-progress-track">
                        <div className="pp-progress-fill" style={{ width: `${Math.min(100, pct)}%` }} />
                      </div>
                    )}
                  </div>
                  <div style={{ padding: '12px 14px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--text-muted)', marginBottom: 4 }}>
                      <span>
                        E{ep.episodeNumber}
                      </span>
                      {ep.runtime && <span>{ep.runtime} min</span>}
                    </div>
                    <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 4 }}>{ep.name}</div>
                    {ep.overview && (
                      <div
                        style={{
                          fontSize: 12.5,
                          color: 'var(--text-secondary)',
                          display: '-webkit-box',
                          WebkitLineClamp: 2,
                          WebkitBoxOrient: 'vertical',
                          overflow: 'hidden',
                        }}
                      >
                        {ep.overview}
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Regional Watch Availability */}
      {configQuery.data?.capabilities.watchAvailability && (
        <section className="pp-section">
          <div className="pp-section-head">
            <h2 className="pp-section-title">
              {copy.media.whereToWatch} ({region})
            </h2>
          </div>
          {availQuery.isLoading ? (
            <div className="pp-skeleton" style={{ height: 64 }} />
          ) : hasAnyProvider && providers ? (
            <div className="pp-panel" style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
              {[...providers.flatrate, ...providers.free, ...providers.ads, ...providers.rent, ...providers.buy]
                .filter((p, idx, arr) => arr.findIndex((x) => x.id === p.id) === idx)
                .map((p) => (
                  <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    {p.logoPath && (
                      <img
                        src={`https://image.tmdb.org/t/p/w92${p.logoPath}`}
                        alt={p.name}
                        style={{ width: 34, height: 34, borderRadius: 8 }}
                      />
                    )}
                    <span style={{ fontSize: 13.5, fontWeight: 500 }}>{p.name}</span>
                  </div>
                ))}
            </div>
          ) : (
            <div className="pp-panel" style={{ color: 'var(--text-secondary)', fontSize: 13.5 }}>
              {copy.media.unavailableRegion}
            </div>
          )}
        </section>
      )}

      {/* Cast */}
      {detail.cast.length > 0 && (
        <section className="pp-section">
          <div className="pp-section-head">
            <h2 className="pp-section-title">{copy.media.cast}</h2>
          </div>
          <div className="pp-rail-scroll">
            {detail.cast.slice(0, 18).map((c) => (
              <div key={`${c.id}-${c.character}`} style={{ flex: '0 0 116px', textAlign: 'center' }}>
                <div
                  style={{
                    width: 96,
                    height: 96,
                    margin: '0 auto 8px',
                    borderRadius: '50%',
                    overflow: 'hidden',
                    background: 'var(--bg-surface)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  {c.profilePath ? (
                    <img
                      src={profileUrl(c.profilePath) ?? ''}
                      alt={c.name}
                      loading="lazy"
                      style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                    />
                  ) : null}
                </div>
                <div style={{ fontSize: 12.5, fontWeight: 600 }}>{c.name}</div>
                <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{c.character}</div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Collection */}
      {detail.collection && detail.collection.parts.length > 1 && (
        <MediaRow title={detail.collection.name} items={detail.collection.parts} />
      )}

      {/* More Like This */}
      {detail.similar.length > 0 && <MediaRow title={copy.media.moreLikeThis} items={detail.similar} />}

      {/* Integrated Player Modal */}
      {playerTarget && (
        <VideoPlayerModal
          media={detail}
          playback={playbackQuery.data}
          loading={playbackQuery.isLoading}
          season={playerTarget.season}
          episode={playerTarget.episode}
          episodeTitle={playerTarget.episodeTitle}
          stillPath={playerTarget.stillPath}
          startAtSeconds={
            resumeEntry &&
            resumeEntry.season === playerTarget.season &&
            resumeEntry.episode === playerTarget.episode
              ? resumeEntry.position_seconds
              : 0
          }
          mode={playerTarget.mode}
          onClose={() => setPlayerTarget(null)}
        />
      )}
    </div>
  );
}
