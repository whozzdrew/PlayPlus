import type { MediaDetail, MediaSummary, MediaType, UserPlaybackPreferences } from '@shared/types';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookmarkIcon,
  CheckIcon,
  FilmIcon,
  GlobeIcon,
  HeartIcon,
  HomeIcon,
  PlayIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  StarIcon,
  TvIcon,
} from '@/components/Icons';
import { GuiaTvView } from '@/components/GuiaTvView';
import { VideoPlayerModal } from '@/components/VideoPlayerModal';
import { api, getStoredPlaybackPrefs } from '@/lib/api';
import { formatRuntime, tvBackdropUrl, tvPosterUrl } from '@/lib/media';
import { useAuth } from '@/state/AuthContext';
import { entryToSummary, useLibrary } from '@/state/useLibrary';
import './tv.css';
import { useDpadNavigation } from './useDpadNavigation';

type TvTab = 'home' | 'movies' | 'series' | 'live' | 'search' | 'library' | 'settings';

const KBD_KEYS = [
  'a', 'b', 'c', 'd', 'e', 'f',
  'g', 'h', 'i', 'j', 'k', 'l',
  'm', 'n', 'o', 'p', 'q', 'r',
  's', 't', 'u', 'v', 'w', 'x',
  'y', 'z', '1', '2', '3', '4',
  '5', '6', '7', '8', '9', '0',
];

const INITIAL_ROW_ITEMS = 10;
const ROW_STEP = 8;
const GRID_WINDOW_SIZE = 30;
const GRID_SHIFT_STEP = 12;

interface TvMediaRowProps {
  title: string;
  rowKey: string;
  items: Array<{ media: MediaSummary; wide?: boolean; progressPct?: number }>;
  onSelect: (m: MediaSummary) => void;
}

/** Lazily expands long horizontal rows on D-pad focus so Fire Stick WebView mounts minimal cards initially. */
function TvMediaRow({ title, rowKey, items, onSelect }: TvMediaRowProps) {
  const [limit, setLimit] = useState(INITIAL_ROW_ITEMS);
  const visible = items.length > limit ? items.slice(0, limit) : items;

  return (
    <section className="tv-row" data-tv-row={rowKey}>
      <h2 className="tv-row-title">{title}</h2>
      <div className="tv-row-scroll">
        {visible.map(({ media: m, wide, progressPct }, idx) => {
          const src = wide ? tvBackdropUrl(m.backdropPath) ?? tvPosterUrl(m.posterPath) : tvPosterUrl(m.posterPath);
          return (
            <button
              key={`${wide ? 'w' : 'p'}-${m.type}-${m.id}`}
              type="button"
              data-tv-focus="true"
              data-tv-key={`${rowKey}-${m.type}-${m.id}`}
              className={`tv-card ${wide ? 'is-wide' : ''}`}
              onFocus={() => {
                if (idx >= limit - 3 && limit < items.length) {
                  setLimit((prev) => Math.min(items.length, prev + ROW_STEP));
                }
              }}
              onClick={() => onSelect(m)}
            >
              {src && <img src={src} alt={m.title} loading="lazy" decoding="async" />}
              <div className="tv-card-caption">{m.title}</div>
              {typeof progressPct === 'number' && progressPct > 0 && (
                <div className="pp-progress-track">
                  <div className="pp-progress-fill" style={{ width: `${Math.min(100, Math.max(3, progressPct))}%` }} />
                </div>
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
}

export function TvApp() {
  const { copy, lang, setLang, region } = useAuth();
  const { watchlist, favorites, progress, continueWatching, isInList, toggleList } = useLibrary();

  const [tab, setTab] = useState<TvTab>('home');
  const [selectedTitle, setSelectedTitle] = useState<{ type: MediaType; id: number } | null>(null);
  const [playerTarget, setPlayerTarget] = useState<{
    detail: MediaDetail;
    season: number;
    episode: number;
    episodeTitle: string | null;
    stillPath: string | null;
  } | null>(null);

  const [heroIdx, setHeroIdx] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSeason, setSelectedSeason] = useState<number>(1);
  const [libraryTab, setLibraryTab] = useState<'watchlist' | 'favorites' | 'history'>('watchlist');
  const [tvPrefs, setTvPrefs] = useState<UserPlaybackPreferences>(() => getStoredPlaybackPrefs());
  const [gridWindowStart, setGridWindowStart] = useState(0);
  const lastNavActivityRef = useRef(0);

  // Mark document body as TV mode so global.css disables expensive backdrop-filter blur
  useEffect(() => {
    document.body.classList.add('tv-mode');
    return () => document.body.classList.remove('tv-mode');
  }, []);

  // Track user navigation activity so the hero never changes slides mid-navigation
  useEffect(() => {
    const markActive = () => {
      lastNavActivityRef.current = Date.now();
    };
    window.addEventListener('keydown', markActive, { passive: true });
    return () => window.removeEventListener('keydown', markActive);
  }, []);

  const updateTvPrefs = (patch: Partial<UserPlaybackPreferences>) => {
    setTvPrefs((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem('playplus.playback_prefs', JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const handleBack = useCallback(() => {
    if (playerTarget) {
      setPlayerTarget(null);
      return;
    }
    if (selectedTitle) {
      setSelectedTitle(null);
      return;
    }
    if (tab !== 'home' && tab !== 'live') {
      setTab('home');
    }
  }, [playerTarget, selectedTitle, tab]);

  // Data queries (auto-sync with Filmpire every 10 minutes)
  const homeQuery = useQuery({
    queryKey: ['home'],
    queryFn: api.home,
    staleTime: 5 * 60 * 1000,
    refetchInterval: 10 * 60 * 1000,
  });
  const moviesQuery = useInfiniteQuery({
    queryKey: ['tv-browse', 'movie'],
    enabled: tab === 'movies',
    initialPageParam: 1,
    queryFn: ({ pageParam }) => api.browse({ type: 'movie', sort: 'popular', page: pageParam }),
    getNextPageParam: (last) => (last.hasMore ? last.page + 1 : undefined),
  });
  const seriesQuery = useInfiniteQuery({
    queryKey: ['tv-browse', 'tv'],
    enabled: tab === 'series',
    initialPageParam: 1,
    queryFn: ({ pageParam }) => api.browse({ type: 'tv', sort: 'popular', page: pageParam }),
    getNextPageParam: (last) => (last.hasMore ? last.page + 1 : undefined),
  });
  const searchResQuery = useQuery({
    queryKey: ['tv-search', searchQuery],
    enabled: tab === 'search' && searchQuery.trim().length >= 1,
    queryFn: ({ signal }) => api.search(searchQuery.trim(), 'title', 1, signal),
  });

  const detailQuery = useQuery({
    queryKey: ['detail', selectedTitle?.type, selectedTitle?.id, lang],
    enabled: Boolean(selectedTitle),
    queryFn: () => api.detail(selectedTitle!.type, selectedTitle!.id, lang),
  });

  const routeKey = `${tab}-${selectedTitle?.type ?? ''}-${selectedTitle?.id ?? ''}-${Boolean(detailQuery.data)}-${Boolean(playerTarget)}`;
  useDpadNavigation(handleBack, routeKey);

  const detail = detailQuery.data;
  const firstRegularSeason = detail?.seasons.find((s) => s.seasonNumber > 0)?.seasonNumber;
  const defaultSeason = firstRegularSeason ?? detail?.seasons[0]?.seasonNumber ?? 1;

  useEffect(() => {
    if (detail?.type === 'tv') setSelectedSeason(defaultSeason);
  }, [detail?.id, detail?.type, defaultSeason]);

  const seasonQuery = useQuery({
    queryKey: ['season', selectedTitle?.id, selectedSeason],
    enabled: Boolean(detail && detail.type === 'tv'),
    queryFn: () => api.season(selectedTitle!.id, selectedSeason),
  });

  const playbackQuery = useQuery({
    queryKey: ['playback', playerTarget?.detail.type, playerTarget?.detail.id, playerTarget?.season ?? 0, playerTarget?.episode ?? 0, region],
    enabled: Boolean(playerTarget),
    queryFn: () =>
      api.playback(playerTarget!.detail.type, playerTarget!.detail.id, {
        season: playerTarget!.season,
        episode: playerTarget!.episode,
        region,
      }),
  });

  // Hero auto-advance (paused while user is navigating or focused below the hero)
  const heroSlides = (homeQuery.data?.featured ?? []).slice(0, 6);
  useEffect(() => {
    if (tab !== 'home' || selectedTitle || playerTarget || heroSlides.length <= 1) return;
    const t = window.setInterval(() => {
      if (Date.now() - lastNavActivityRef.current < 10000) return;
      const active = document.activeElement;
      if (active instanceof HTMLElement && (active.closest('.tv-row') || active.closest('.tv-rail'))) return;
      setHeroIdx((i) => (i + 1) % heroSlides.length);
    }, 8500);
    return () => window.clearInterval(t);
  }, [heroSlides.length, playerTarget, selectedTitle, tab]);

  // Reset catalog window when switching between movies/series tabs
  useEffect(() => {
    setGridWindowStart(0);
  }, [tab]);

  const currentHero = heroSlides[heroIdx] ?? heroSlides[0];

  const catalogItems = useMemo(() => {
    if (tab !== 'movies' && tab !== 'series') return [];
    const pages = (tab === 'movies' ? moviesQuery.data : seriesQuery.data)?.pages ?? [];
    return pages.flatMap((p) => p.results);
  }, [moviesQuery.data, seriesQuery.data, tab]);

  const openTitle = (m: MediaSummary) => {
    setSelectedTitle({ type: m.type, id: m.id });
  };

  const launchPlay = async (m: MediaSummary) => {
    const d = await api.detail(m.type, m.id, lang);
    const saved = progress.find((p) => p.media_type === d.type && p.media_id === d.id && !p.completed);
    setPlayerTarget({
      detail: d,
      season: d.type === 'tv' ? saved?.season || 1 : 0,
      episode: d.type === 'tv' ? saved?.episode || 1 : 0,
      episodeTitle: saved?.episode_title ?? null,
      stillPath: saved?.still_path ?? null,
    });
  };

  const handleCardSelect = (m: MediaSummary) => (m.type === 'movie' ? launchPlay(m) : openTitle(m));

  const renderCard = (m: MediaSummary, wide = false, progressPct?: number, rowKey = 'row') => {
    const src = wide ? tvBackdropUrl(m.backdropPath) ?? tvPosterUrl(m.posterPath) : tvPosterUrl(m.posterPath);
    return (
      <button
        key={`${wide ? 'w' : 'p'}-${m.type}-${m.id}`}
        type="button"
        data-tv-focus="true"
        data-tv-key={`${rowKey}-${m.type}-${m.id}`}
        className={`tv-card ${wide ? 'is-wide' : ''}`}
        onClick={() => handleCardSelect(m)}
      >
        {src && <img src={src} alt={m.title} loading="lazy" decoding="async" />}
        <div className="tv-card-caption">{m.title}</div>
        {typeof progressPct === 'number' && progressPct > 0 && (
          <div className="pp-progress-track">
            <div className="pp-progress-fill" style={{ width: `${Math.min(100, Math.max(3, progressPct))}%` }} />
          </div>
        )}
      </button>
    );
  };

  return (
    <div className="tv-root">
      {/* Left Collapsible Netflix-TV Rail */}
      <aside className="tv-rail" aria-label="TV navigation">
        <div className="tv-brand">
          <span className="tv-brand-mini">+</span>
          <span className="tv-brand-full">
            <span>Play+</span>
            <span className="tv-brand-sub">TV</span>
          </span>
        </div>

        <nav className="tv-nav-list">
          {(
            [
              { id: 'search', label: copy.nav.search, icon: <SearchIcon /> },
              { id: 'home', label: copy.nav.home, icon: <HomeIcon /> },
              { id: 'movies', label: copy.nav.movies, icon: <FilmIcon /> },
              { id: 'series', label: copy.nav.series, icon: <TvIcon /> },
              { id: 'live', label: lang === 'es' ? 'TV en Vivo' : 'Live TV', icon: <GlobeIcon /> },
              { id: 'library', label: copy.nav.library, icon: <BookmarkIcon /> },
              { id: 'settings', label: copy.profile.title, icon: <SettingsIcon /> },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              data-tv-focus="true"
              data-tv-key={`nav-${item.id}`}
              className={`tv-nav-btn ${tab === item.id && !selectedTitle ? 'is-active' : ''}`}
              onClick={() => {
                setSelectedTitle(null);
                setTab(item.id);
                window.setTimeout(() => {
                  const target =
                    document.querySelector<HTMLElement>('.tv-stage [data-tv-autofocus="true"]') ??
                    document.querySelector<HTMLElement>('.tv-stage [data-tv-focus="true"]');
                  target?.focus({ preventScroll: true });
                }, 80);
              }}
            >
              <span style={{ flexShrink: 0, display: 'inline-flex' }}>{item.icon}</span>
              <span className="tv-nav-label">{item.label}</span>
            </button>
          ))}
        </nav>
      </aside>

      {/* Main TV Stage */}
      <main className="tv-stage">
        {/* Title Detail View */}
        {selectedTitle ? (
          detailQuery.isLoading || !detail ? (
            <div data-tv-scope="true" style={{ padding: 64, display: 'flex', flexDirection: 'column', gap: 18, alignItems: 'flex-start' }}>
              <div style={{ fontSize: 18, color: 'var(--text-secondary)' }}>Cargando…</div>
              <button
                type="button"
                data-tv-focus="true"
                data-tv-autofocus="true"
                className="tv-btn"
                onClick={() => setSelectedTitle(null)}
              >
                Volver
              </button>
            </div>
          ) : (
            <div>
              <section className="tv-hero" style={{ height: '66vh' }}>
                {detail.backdropPath && (
                  <div
                    className="tv-hero-bg"
                    style={{ backgroundImage: `url("${tvBackdropUrl(detail.backdropPath)}")` }}
                  />
                )}
                <div className="tv-hero-scrim" />
                <div className="tv-hero-body" style={{ maxWidth: 720 }}>
                  <h1 className="tv-hero-title">{detail.title}</h1>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 14, fontSize: 15, color: 'var(--text-silver)' }}>
                    {detail.rating && (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontWeight: 700 }}>
                        <StarIcon style={{ color: 'var(--accent-rating)' }} />
                        {detail.rating.toFixed(1)}
                      </span>
                    )}
                    {detail.year && <span>{detail.year}</span>}
                    {formatRuntime(detail.runtime) && <span>{formatRuntime(detail.runtime)}</span>}
                    <span className="pp-badge">HD</span>
                  </div>
                  {detail.overview && <p className="tv-hero-desc">{detail.overview}</p>}
                  <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      data-tv-focus="true"
                      data-tv-autofocus="true"
                      className="tv-btn is-primary"
                      onClick={() => {
                        const saved = progress.find((p) => p.media_type === detail.type && p.media_id === detail.id && !p.completed);
                        setPlayerTarget({
                          detail,
                          season: detail.type === 'tv' ? saved?.season || selectedSeason : 0,
                          episode: detail.type === 'tv' ? saved?.episode || 1 : 0,
                          episodeTitle: saved?.episode_title ?? null,
                          stillPath: saved?.still_path ?? null,
                        });
                      }}
                    >
                      <PlayIcon />
                      <span>{copy.actions.play}</span>
                    </button>

                    <button
                      type="button"
                      data-tv-focus="true"
                      className="tv-btn"
                      onClick={() => toggleList.mutate({ media: detail, list: 'watchlist' })}
                    >
                      {isInList(detail.type, detail.id, 'watchlist') ? <CheckIcon /> : <PlusIcon />}
                      <span>{isInList(detail.type, detail.id, 'watchlist') ? copy.actions.inList : copy.actions.addToList}</span>
                    </button>

                    <button
                      type="button"
                      data-tv-focus="true"
                      className="tv-btn"
                      onClick={() => toggleList.mutate({ media: detail, list: 'favorite' })}
                    >
                      <HeartIcon filled={isInList(detail.type, detail.id, 'favorite')} />
                      <span>{copy.actions.favorite}</span>
                    </button>

                    <button
                      type="button"
                      data-tv-focus="true"
                      className="tv-btn"
                      onClick={() => setSelectedTitle(null)}
                    >
                      Volver
                    </button>
                  </div>
                </div>
              </section>

              {/* TV Seasons & Episodes */}
              {detail.type === 'tv' && detail.seasons.length > 0 && (
                <section className="tv-row">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 18 }}>
                    <h2 className="tv-row-title" style={{ margin: 0, marginRight: 10 }}>
                      {copy.media.episodes}
                    </h2>
                    {detail.seasons.map((s) => (
                      <button
                        key={s.seasonNumber}
                        type="button"
                        data-tv-focus="true"
                        className={`tv-btn ${selectedSeason === s.seasonNumber ? 'is-primary' : ''}`}
                        style={{ height: 38, padding: '0 18px', fontSize: 14 }}
                        onClick={() => setSelectedSeason(s.seasonNumber)}
                      >
                        {s.name}
                      </button>
                    ))}
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    {(seasonQuery.data?.episodes ?? []).map((ep) => (
                      <button
                        key={ep.id}
                        type="button"
                        data-tv-focus="true"
                        data-tv-key={`ep-${ep.id}`}
                        className="tv-ep-row"
                        onClick={() =>
                          setPlayerTarget({
                            detail,
                            season: ep.seasonNumber,
                            episode: ep.episodeNumber,
                            episodeTitle: ep.name,
                            stillPath: ep.stillPath,
                          })
                        }
                      >
                        <div className="pp-episode-thumb" style={{ flex: '0 0 210px', width: 210 }}>
                          {(ep.stillPath || detail.backdropPath || detail.posterPath) && (
                            <img
                              src={
                                tvBackdropUrl(ep.stillPath ?? detail.backdropPath) ??
                                tvPosterUrl(detail.posterPath) ??
                                ''
                              }
                              alt={ep.name}
                              loading="lazy"
                              decoding="async"
                            />
                          )}
                        </div>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: 17, fontWeight: 700, marginBottom: 6 }}>
                            {ep.episodeNumber}. {ep.name}
                            {ep.runtime ? <span style={{ color: 'var(--text-muted)', fontSize: 13, marginLeft: 10 }}>{ep.runtime}m</span> : null}
                          </div>
                          {ep.overview && (
                            <p style={{ margin: 0, fontSize: 14, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                              {ep.overview}
                            </p>
                          )}
                        </div>
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {detail.similar.length > 0 && (
                <TvMediaRow
                  title={copy.media.moreLikeThis}
                  rowKey="similar"
                  items={detail.similar.map((m) => ({ media: m }))}
                  onSelect={handleCardSelect}
                />
              )}
            </div>
          )
        ) : tab === 'home' ? (
          /* TV Home */
          <div>
            {currentHero && (
              <section className="tv-hero">
                <AnimatePresence mode="sync">
                  {currentHero.backdropPath && (
                    <motion.div
                      key={`tv-hero-${currentHero.id}`}
                      className="tv-hero-bg"
                      style={{ backgroundImage: `url("${tvBackdropUrl(currentHero.backdropPath)}")` }}
                      initial={{ opacity: 0, scale: 1.04 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.85 }}
                    />
                  )}
                </AnimatePresence>
                <div className="tv-hero-scrim" />
                <div className="tv-hero-body">
                  <h1 className="tv-hero-title">{currentHero.title}</h1>
                  {currentHero.overview && <p className="tv-hero-desc">{currentHero.overview}</p>}
                  <div style={{ display: 'flex', gap: 14 }}>
                    <button
                      type="button"
                      data-tv-focus="true"
                      data-tv-key="hero-play"
                      data-tv-autofocus="true"
                      className="tv-btn is-primary"
                      onClick={() => launchPlay(currentHero)}
                    >
                      <PlayIcon />
                      <span>{copy.actions.play}</span>
                    </button>
                    <button
                      type="button"
                      data-tv-focus="true"
                      data-tv-key="hero-info"
                      className="tv-btn"
                      onClick={() => openTitle(currentHero)}
                    >
                      <span>Info</span>
                    </button>
                  </div>
                </div>
              </section>
            )}

            {continueWatching.length > 0 && (
              <TvMediaRow
                title={copy.rows.continue_watching}
                rowKey="continue"
                items={continueWatching.map((p) => ({
                  media: entryToSummary(p),
                  wide: true,
                  progressPct: p.duration_seconds > 0 ? (p.position_seconds / p.duration_seconds) * 100 : 0,
                }))}
                onSelect={handleCardSelect}
              />
            )}

            {(homeQuery.data?.rows ?? []).map((row) => (
              <TvMediaRow
                key={row.key}
                title={copy.rows[row.key] ?? row.key}
                rowKey={row.key}
                items={row.items.map((m) => ({ media: m }))}
                onSelect={handleCardSelect}
              />
            ))}
          </div>
        ) : tab === 'movies' || tab === 'series' ? (
          /* TV Movies / Series Grid (windowed to cap DOM nodes on Fire Stick) */
          (() => {
            const safeStart = Math.min(gridWindowStart, Math.max(0, catalogItems.length - GRID_WINDOW_SIZE));
            const windowEnd = Math.min(catalogItems.length, safeStart + GRID_WINDOW_SIZE);
            const visibleCatalog = catalogItems.slice(safeStart, windowEnd);
            return (
              <div style={{ padding: '40px 56px' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 22 }}>
                  <h1 style={{ margin: 0, fontSize: 32, fontWeight: 800 }}>
                    {tab === 'movies' ? copy.nav.movies : copy.nav.series}
                  </h1>
                  {safeStart > 0 && (
                    <button
                      type="button"
                      data-tv-focus="true"
                      className="tv-btn"
                      onClick={() => setGridWindowStart((s) => Math.max(0, s - GRID_SHIFT_STEP))}
                    >
                      {lang === 'es' ? '↑ Anteriores' : '↑ Previous'}
                    </button>
                  )}
                </div>
                <div className="tv-grid">
                  {visibleCatalog.map((m, idx) => {
                    const src = tvPosterUrl(m.posterPath);
                    return (
                      <button
                        key={`${m.type}-${m.id}`}
                        type="button"
                        data-tv-focus="true"
                        data-tv-key={`grid-${m.type}-${m.id}`}
                        data-tv-autofocus={idx === 0 ? 'true' : undefined}
                        className="tv-card"
                        onFocus={() => {
                          if (idx < 6 && safeStart > 0) {
                            setGridWindowStart((s) => Math.max(0, s - GRID_SHIFT_STEP));
                          } else if (idx >= visibleCatalog.length - 6 && windowEnd < catalogItems.length) {
                            setGridWindowStart((s) => Math.min(Math.max(0, catalogItems.length - GRID_WINDOW_SIZE), s + GRID_SHIFT_STEP));
                          }
                        }}
                        onClick={() => openTitle(m)}
                      >
                        {src && <img src={src} alt={m.title} loading="lazy" decoding="async" />}
                        <div className="tv-card-caption">{m.title}</div>
                      </button>
                    );
                  })}
                </div>
                {(tab === 'movies' ? moviesQuery.hasNextPage : seriesQuery.hasNextPage) && (
                  <div style={{ marginTop: 28, display: 'flex', justifyContent: 'center' }}>
                    <button
                      type="button"
                      data-tv-focus="true"
                      data-tv-key="tv-load-more"
                      className="tv-btn is-primary"
                      disabled={tab === 'movies' ? moviesQuery.isFetchingNextPage : seriesQuery.isFetchingNextPage}
                      onClick={() => {
                        const q = tab === 'movies' ? moviesQuery : seriesQuery;
                        q.fetchNextPage().then(() => {
                          setGridWindowStart((s) => Math.max(s, catalogItems.length - GRID_SHIFT_STEP));
                        });
                      }}
                    >
                      {(tab === 'movies' ? moviesQuery.isFetchingNextPage : seriesQuery.isFetchingNextPage)
                        ? (lang === 'es' ? 'Cargando...' : 'Loading...')
                        : copy.actions.loadMore}
                    </button>
                  </div>
                )}
              </div>
            );
          })()
        ) : tab === 'live' ? (
          <GuiaTvView onExit={() => setTab('home')} />
        ) : tab === 'search' ? (
          /* TV On-Screen Keyboard Search (Netflix TV style: fixed keyboard, scrollable vertical posters) */
          (() => {
            const qLower = searchQuery.trim().toLowerCase();
            const homePool = [
              ...(homeQuery.data?.featured ?? []),
              ...(homeQuery.data?.rows.flatMap((r) => r.items) ?? []),
            ];
            const seenIds = new Set<string>();
            const dedupedPool = homePool.filter((item) => {
              const k = `${item.type}-${item.id}`;
              if (seenIds.has(k)) return false;
              seenIds.add(k);
              return true;
            });
            const localMatches = qLower
              ? dedupedPool.filter((m) => m.title.toLowerCase().startsWith(qLower))
              : dedupedPool;
            const apiResults = searchResQuery.data?.results ?? [];
            const mergedSeen = new Set<string>();
            const searchItems = (qLower ? [...localMatches, ...apiResults] : dedupedPool).filter((m) => {
              const k = `${m.type}-${m.id}`;
              if (mergedSeen.has(k)) return false;
              mergedSeen.add(k);
              return true;
            });

            return (
              <div className="tv-search-layout">
                <div className="tv-search-left">
                  <button
                    type="button"
                    data-tv-focus="true"
                    className="tv-btn"
                    style={{ width: '100%', height: 38, fontSize: 13.5, marginBottom: 10, background: 'transparent', border: '1.5px solid rgba(255,255,255,0.28)' }}
                    onClick={() => setTab('home')}
                  >
                    {lang === 'es' ? 'Volver a explorar' : 'Back to Browse'}
                  </button>

                  <div className="tv-kbd-top">
                    <button
                      type="button"
                      data-tv-focus="true"
                      className="tv-key"
                      aria-label="Space"
                      onClick={() => setSearchQuery((q) => q + ' ')}
                    >
                      ␣
                    </button>
                    <button
                      type="button"
                      data-tv-focus="true"
                      className="tv-key"
                      aria-label="Backspace"
                      onClick={() => setSearchQuery((q) => q.slice(0, -1))}
                    >
                      ⌫
                    </button>
                  </div>

                  <div className="tv-kbd-grid">
                    {KBD_KEYS.map((k, idx) => (
                      <button
                        key={k}
                        type="button"
                        data-tv-focus="true"
                        data-tv-autofocus={idx === 0 ? 'true' : undefined}
                        className="tv-key"
                        onClick={() => setSearchQuery((q) => q + k)}
                      >
                        {k}
                      </button>
                    ))}
                  </div>

                  {/* Autocomplete / Quick Suggestions */}
                  <div className="tv-suggest-list">
                    {searchItems.slice(0, 5).map((item) => (
                      <button
                        key={`sug-${item.type}-${item.id}`}
                        type="button"
                        data-tv-focus="true"
                        className="tv-suggest-btn"
                        onClick={() => setSearchQuery(item.title)}
                      >
                        {item.title}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="tv-search-results-pane">
                  <h1 style={{ margin: '0 0 16px', fontSize: 26, fontWeight: 700, minHeight: 34, flexShrink: 0 }}>
                    {searchQuery || <span style={{ color: 'var(--text-muted)', fontSize: 19 }}>{copy.search.placeholder}</span>}
                  </h1>
                  <div className="tv-search-grid">
                    {searchItems.map((m) => renderCard(m, true, undefined, 'search'))}
                  </div>
                </div>
              </div>
            );
          })()
        ) : tab === 'library' ? (
          /* TV Library */
          <div style={{ padding: '40px 56px' }}>
            <div style={{ display: 'flex', gap: 14, marginBottom: 24, alignItems: 'center' }}>
              <h1 style={{ margin: 0, fontSize: 32, fontWeight: 800, marginRight: 16 }}>{copy.library.title}</h1>
              {(['watchlist', 'favorites', 'history'] as const).map((lt, idx) => (
                <button
                  key={lt}
                  type="button"
                  data-tv-focus="true"
                  data-tv-autofocus={idx === 0 ? 'true' : undefined}
                  className={`tv-btn ${libraryTab === lt ? 'is-primary' : ''}`}
                  onClick={() => setLibraryTab(lt)}
                >
                  {copy.library[lt]}
                </button>
              ))}
            </div>
            <div className="tv-grid">
              {(libraryTab === 'watchlist'
                ? watchlist.map((i) => entryToSummary(i))
                : libraryTab === 'favorites'
                  ? favorites.map((i) => entryToSummary(i))
                  : progress.map((p) => entryToSummary(p))
              ).map((m) => renderCard(m))}
            </div>
          </div>
        ) : (
          /* TV Settings */
          <div style={{ padding: '48px 56px', maxWidth: 680, display: 'flex', flexDirection: 'column', gap: 18 }}>
            <h1 style={{ margin: '0 0 8px', fontSize: 32, fontWeight: 800 }}>{copy.profile.title}</h1>
            <button
              type="button"
              data-tv-focus="true"
              data-tv-autofocus="true"
              className="tv-btn"
              style={{ justifyContent: 'space-between' }}
              onClick={() => setLang(lang === 'es' ? 'en' : 'es')}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
                <GlobeIcon /> {copy.profile.language}
              </span>
              <span>{lang === 'es' ? 'Español' : 'English'}</span>
            </button>
            <button
              type="button"
              data-tv-focus="true"
              className="tv-btn"
              style={{ justifyContent: 'space-between' }}
              onClick={() =>
                updateTvPrefs({
                  preferredAudio: tvPrefs.preferredAudio === 'en' ? 'es-419' : 'en',
                })
              }
            >
              <span>{lang === 'es' ? 'Audio de reproducción predeterminado' : 'Default Playback Audio'}</span>
              <span>{tvPrefs.preferredAudio === 'en' ? 'Inglés / Original' : 'Español'}</span>
            </button>
            <button
              type="button"
              data-tv-focus="true"
              className="tv-btn"
              style={{ justifyContent: 'space-between' }}
              onClick={() => {
                const order = ['es', 'en', 'off'];
                const next = order[(order.indexOf(tvPrefs.preferredSubtitles) + 1) % order.length];
                updateTvPrefs({ preferredSubtitles: next });
              }}
            >
              <span>{lang === 'es' ? 'Subtítulos predeterminados' : 'Default Subtitles'}</span>
              <span>
                {tvPrefs.preferredSubtitles === 'es'
                  ? 'Español'
                  : tvPrefs.preferredSubtitles === 'en'
                    ? 'English'
                    : 'Off'}
              </span>
            </button>
            {import.meta.env.VITE_TV_ONLY !== 'true' && (
              <button
                type="button"
                data-tv-focus="true"
                className="tv-btn"
                onClick={() => {
                  window.location.href = '/';
                }}
              >
                Switch to Standard / Mobile View
              </button>
            )}
          </div>
        )}
      </main>

      {/* Fullscreen TV Player */}
      {playerTarget && (
        <VideoPlayerModal
          key={`${playerTarget.detail.type}-${playerTarget.detail.id}-${playerTarget.season}-${playerTarget.episode}`}
          media={playerTarget.detail}
          playback={playbackQuery.data}
          loading={playbackQuery.isLoading}
          season={playerTarget.season}
          episode={playerTarget.episode}
          episodeTitle={playerTarget.episodeTitle}
          stillPath={playerTarget.stillPath}
          startAtSeconds={(() => {
            const saved = progress.find(
              (p) =>
                p.media_type === playerTarget.detail.type &&
                p.media_id === playerTarget.detail.id &&
                (playerTarget.detail.type === 'movie' ||
                  (p.season === playerTarget.season && p.episode === playerTarget.episode)) &&
                !p.completed,
            );
            return saved?.position_seconds ?? 0;
          })()}
          onNextEpisode={
            playerTarget.detail.type === 'tv'
              ? async () => {
                  try {
                    const curSeason = await api.season(playerTarget.detail.id, playerTarget.season);
                    const nextEp = curSeason.episodes.find((e) => e.episodeNumber === playerTarget.episode + 1);
                    if (nextEp) {
                      setPlayerTarget({
                        detail: playerTarget.detail,
                        season: nextEp.seasonNumber,
                        episode: nextEp.episodeNumber,
                        episodeTitle: nextEp.name,
                        stillPath: nextEp.stillPath,
                      });
                      return;
                    }
                    const nextSeasonMeta = playerTarget.detail.seasons.find(
                      (s) => s.seasonNumber === playerTarget.season + 1,
                    );
                    if (nextSeasonMeta) {
                      const nextSeasonData = await api.season(playerTarget.detail.id, nextSeasonMeta.seasonNumber);
                      const firstEp = nextSeasonData.episodes[0];
                      setPlayerTarget({
                        detail: playerTarget.detail,
                        season: nextSeasonMeta.seasonNumber,
                        episode: firstEp?.episodeNumber ?? 1,
                        episodeTitle: firstEp?.name ?? null,
                        stillPath: firstEp?.stillPath ?? null,
                      });
                    }
                  } catch {
                    // ignore if at final episode
                  }
                }
              : undefined
          }
          startFullscreen
          onClose={() => setPlayerTarget(null)}
        />
      )}
    </div>
  );
}
