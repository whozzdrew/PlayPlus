import type { MediaDetail, MediaSummary, MediaType } from '@shared/types';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useState } from 'react';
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
import { VideoPlayerModal } from '@/components/VideoPlayerModal';
import { LiveTvPlayerModal } from '@/components/LiveTvPlayerModal';
import { api } from '@/lib/api';
import {
  detectIpCountry,
  fetchLiveChannels,
  LIVE_CATEGORIES,
  LIVE_COUNTRIES,
  type LiveChannel,
} from '@/lib/liveTv';
import { backdropUrl, formatRuntime, posterUrl } from '@/lib/media';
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
  const [liveCountry, setLiveCountry] = useState<string>('US');
  const [liveCategory, setLiveCategory] = useState<string>('All');
  const [liveSearch, setLiveSearch] = useState<string>('');
  const [liveSearchOpen, setLiveSearchOpen] = useState<boolean>(false);
  const [liveDetectedName, setLiveDetectedName] = useState<string | null>(null);
  const [activeLiveChannel, setActiveLiveChannel] = useState<LiveChannel | null>(null);

  useEffect(() => {
    detectIpCountry().then((geo) => {
      if (LIVE_COUNTRIES.some((c) => c.code === geo.code)) setLiveCountry(geo.code);
      setLiveDetectedName(geo.name);
    });
  }, []);

  const handleBack = useCallback(() => {
    if (activeLiveChannel) {
      setActiveLiveChannel(null);
      return;
    }
    if (playerTarget) {
      setPlayerTarget(null);
      return;
    }
    if (selectedTitle) {
      setSelectedTitle(null);
      return;
    }
    if (tab !== 'home') {
      setTab('home');
    }
  }, [activeLiveChannel, playerTarget, selectedTitle, tab]);

  const routeKey = `${tab}-${selectedTitle?.type ?? ''}-${selectedTitle?.id ?? ''}-${Boolean(playerTarget)}-${Boolean(activeLiveChannel)}`;
  useDpadNavigation(handleBack, routeKey);

  // Data queries (auto-sync with Filmpire every 10 minutes)
  const homeQuery = useQuery({
    queryKey: ['home'],
    queryFn: api.home,
    staleTime: 5 * 60 * 1000,
    refetchInterval: 10 * 60 * 1000,
  });
  const liveQuery = useQuery({
    queryKey: ['tv-live', liveCountry],
    enabled: tab === 'live',
    queryFn: () => fetchLiveChannels(liveCountry),
    staleTime: 10 * 60 * 1000,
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
    enabled: tab === 'search' && searchQuery.trim().length >= 2,
    queryFn: ({ signal }) => api.search(searchQuery.trim(), 'title', 1, signal),
  });

  const detailQuery = useQuery({
    queryKey: ['detail', selectedTitle?.type, selectedTitle?.id, lang],
    enabled: Boolean(selectedTitle),
    queryFn: () => api.detail(selectedTitle!.type, selectedTitle!.id, lang),
  });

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

  // Hero auto-advance
  const heroSlides = (homeQuery.data?.featured ?? []).slice(0, 6);
  useEffect(() => {
    if (tab !== 'home' || selectedTitle || playerTarget || heroSlides.length <= 1) return;
    const t = window.setInterval(() => setHeroIdx((i) => (i + 1) % heroSlides.length), 8500);
    return () => window.clearInterval(t);
  }, [heroSlides.length, playerTarget, selectedTitle, tab]);

  const currentHero = heroSlides[heroIdx] ?? heroSlides[0];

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

  const renderCard = (m: MediaSummary, wide = false, progressPct?: number) => {
    const src = wide
      ? backdropUrl(m.backdropPath, 'w780') ?? posterUrl(m.posterPath, 'w500')
      : posterUrl(m.posterPath, 'w500');
    return (
      <button
        key={`${wide ? 'w' : 'p'}-${m.type}-${m.id}`}
        type="button"
        data-tv-focus="true"
        className={`tv-card ${wide ? 'is-wide' : ''}`}
        onClick={() => openTitle(m)}
      >
        {src && <img src={src} alt={m.title} loading="lazy" />}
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
          <span>Play+</span>
          <span className="tv-brand-sub">TV</span>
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
              className={`tv-nav-btn ${tab === item.id && !selectedTitle ? 'is-active' : ''}`}
              onClick={() => {
                setSelectedTitle(null);
                setTab(item.id);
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
            <div style={{ padding: 64, fontSize: 18, color: 'var(--text-secondary)' }}>Cargando…</div>
          ) : (
            <div>
              <section className="tv-hero" style={{ height: '66vh' }}>
                {detail.backdropPath && (
                  <div
                    className="tv-hero-bg"
                    style={{ backgroundImage: `url("${backdropUrl(detail.backdropPath, 'original')}")` }}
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
                          {ep.stillPath && <img src={backdropUrl(ep.stillPath, 'w780') ?? ''} alt={ep.name} />}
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
                <section className="tv-row">
                  <h2 className="tv-row-title">{copy.media.moreLikeThis}</h2>
                  <div className="tv-row-scroll">{detail.similar.map((m) => renderCard(m))}</div>
                </section>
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
                      style={{ backgroundImage: `url("${backdropUrl(currentHero.backdropPath, 'original')}")` }}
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
              <section className="tv-row">
                <h2 className="tv-row-title">{copy.rows.continue_watching}</h2>
                <div className="tv-row-scroll">
                  {continueWatching.map((p) => {
                    const pct = p.duration_seconds > 0 ? (p.position_seconds / p.duration_seconds) * 100 : 0;
                    return renderCard(entryToSummary(p), true, pct);
                  })}
                </div>
              </section>
            )}

            {(homeQuery.data?.rows ?? []).map((row) => (
              <section key={row.key} className="tv-row">
                <h2 className="tv-row-title">{copy.rows[row.key] ?? row.key}</h2>
                <div className="tv-row-scroll">{row.items.map((m) => renderCard(m))}</div>
              </section>
            ))}
          </div>
        ) : tab === 'movies' || tab === 'series' ? (
          /* TV Movies / Series Grid */
          <div style={{ padding: '40px 56px' }}>
            <h1 style={{ margin: '0 0 22px', fontSize: 32, fontWeight: 800 }}>
              {tab === 'movies' ? copy.nav.movies : copy.nav.series}
            </h1>
            <div className="tv-grid">
              {((tab === 'movies' ? moviesQuery.data : seriesQuery.data)?.pages.flatMap((p) => p.results) ?? []).map((m, idx) => {
                const src = posterUrl(m.posterPath, 'w500');
                return (
                  <button
                    key={`${m.type}-${m.id}`}
                    type="button"
                    data-tv-focus="true"
                    data-tv-autofocus={idx === 0 ? 'true' : undefined}
                    className="tv-card"
                    onClick={() => openTitle(m)}
                  >
                    {src && <img src={src} alt={m.title} loading="lazy" />}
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
                  className="tv-btn"
                  onClick={() => (tab === 'movies' ? moviesQuery.fetchNextPage() : seriesQuery.fetchNextPage())}
                >
                  {copy.actions.loadMore}
                </button>
              </div>
            )}
          </div>
        ) : tab === 'live' ? (
          /* TV Live Guide (Megacable-style EPG + TV-friendly channel search) */
          <div style={{ padding: '32px 48px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16, flexWrap: 'wrap', gap: 12 }}>
              <div>
                <h1 style={{ margin: 0, fontSize: 30, fontWeight: 800 }}>
                  {lang === 'es' ? 'Guía TV en Vivo' : 'Live TV Guide'}
                </h1>
                {liveDetectedName && (
                  <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                    {lang === 'es' ? 'Región IP:' : 'IP Region:'} <strong>{liveDetectedName}</strong>
                  </span>
                )}
              </div>

              <div style={{ display: 'flex', gap: 10 }}>
                <button
                  type="button"
                  data-tv-focus="true"
                  className={`tv-btn ${liveSearchOpen ? 'is-primary' : ''}`}
                  style={{ height: 42, padding: '0 18px', fontSize: 14 }}
                  onClick={() => setLiveSearchOpen((o) => !o)}
                >
                  <SearchIcon />
                  <span>{lang === 'es' ? 'Buscar canal' : 'Find Channel'}</span>
                </button>
              </div>
            </div>

            {/* Region Pills */}
            <div style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 10, marginBottom: 16 }}>
              {LIVE_COUNTRIES.slice(0, 12).map((c) => (
                <button
                  key={c.code}
                  type="button"
                  data-tv-focus="true"
                  className={`tv-btn ${liveCountry === c.code ? 'is-primary' : ''}`}
                  style={{ height: 38, padding: '0 15px', fontSize: 13.5, flexShrink: 0 }}
                  onClick={() => {
                    setLiveCountry(c.code);
                    setLiveCategory('All');
                  }}
                >
                  {c.name}
                </button>
              ))}
            </div>

            {/* Optional TV-friendly Channel Search Keyboard */}
            {liveSearchOpen && (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '320px 1fr',
                  gap: 24,
                  padding: 18,
                  marginBottom: 18,
                  borderRadius: 12,
                  background: '#0b0c10',
                  border: '1px solid var(--border-medium)',
                }}
              >
                <div>
                  <div className="tv-kbd-top">
                    <button type="button" data-tv-focus="true" className="tv-key" onClick={() => setLiveSearch((q) => q + ' ')}>
                      ␣
                    </button>
                    <button type="button" data-tv-focus="true" className="tv-key" onClick={() => setLiveSearch((q) => q.slice(0, -1))}>
                      ⌫
                    </button>
                  </div>
                  <div className="tv-kbd-grid">
                    {KBD_KEYS.map((k) => (
                      <button
                        key={`live-k-${k}`}
                        type="button"
                        data-tv-focus="true"
                        className="tv-key"
                        style={{ height: 38, fontSize: 14 }}
                        onClick={() => setLiveSearch((q) => q + k)}
                      >
                        {k}
                      </button>
                    ))}
                  </div>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 12 }}>
                  <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                    {lang === 'es' ? 'Escribe nombre o número de canal:' : 'Type channel name or number:'}
                  </div>
                  <div style={{ fontSize: 28, fontWeight: 800, minHeight: 38 }}>
                    {liveSearch || <span style={{ color: 'var(--text-muted)', fontSize: 18 }}>ej. sports, 501, fox…</span>}
                  </div>
                  <div style={{ display: 'flex', gap: 10 }}>
                    <button type="button" data-tv-focus="true" className="tv-btn" style={{ height: 38, fontSize: 13 }} onClick={() => setLiveSearch('')}>
                      {lang === 'es' ? 'Limpiar' : 'Clear'}
                    </button>
                    <button type="button" data-tv-focus="true" className="tv-btn" style={{ height: 38, fontSize: 13 }} onClick={() => setLiveSearchOpen(false)}>
                      {lang === 'es' ? 'Cerrar teclado' : 'Close keyboard'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Megacable-style Split EPG: Categories Left + Numbered Channels Right */}
            <div style={{ display: 'grid', gridTemplateColumns: '220px 1fr', gap: 20, alignItems: 'start' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {LIVE_CATEGORIES.map((cat) => {
                  const all = liveQuery.data?.channels ?? [];
                  const count = cat.id === 'All' ? all.length : all.filter((c) => c.category === cat.id).length;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      data-tv-focus="true"
                      className={`tv-btn ${liveCategory === cat.id ? 'is-primary' : ''}`}
                      style={{ justifyContent: 'space-between', height: 44, padding: '0 16px', fontSize: 14 }}
                      onClick={() => setLiveCategory(cat.id)}
                    >
                      <span>{cat[lang]}</span>
                      <span style={{ opacity: 0.7, fontSize: 12 }}>{count}</span>
                    </button>
                  );
                })}
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {(liveQuery.data?.channels ?? [])
                  .filter((c) => {
                    if (liveCategory !== 'All' && c.category !== liveCategory) return false;
                    const q = liveSearch.trim().toLowerCase();
                    if (q && !c.name.toLowerCase().includes(q) && !String(c.number).includes(q)) return false;
                    return true;
                  })
                  .slice(0, 80)
                  .map((ch, idx) => (
                    <button
                      key={ch.id}
                      type="button"
                      data-tv-focus="true"
                      data-tv-autofocus={idx === 0 ? 'true' : undefined}
                      className="tv-ep-row"
                      style={{ padding: '12px 18px', gap: 16 }}
                      onClick={() => setActiveLiveChannel(ch)}
                    >
                      <span style={{ width: 52, fontSize: 16, fontWeight: 800, color: 'var(--text-silver)', fontVariantNumeric: 'tabular-nums' }}>
                        {ch.number}
                      </span>
                      <div
                        style={{
                          width: 48,
                          height: 36,
                          borderRadius: 7,
                          background: '#08090c',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                          padding: 4,
                          overflow: 'hidden',
                        }}
                      >
                        {ch.logo ? (
                          <img src={ch.logo} alt={ch.name} style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
                        ) : (
                          <PlayIcon style={{ width: 13, height: 13 }} />
                        )}
                      </div>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ fontSize: 15.5, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {ch.name}
                        </div>
                        <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>{ch.category}</div>
                      </div>
                      <span style={{ fontSize: 11.5, fontWeight: 700, color: '#5ac489', letterSpacing: '0.06em' }}>● LIVE</span>
                    </button>
                  ))}
              </div>
            </div>
          </div>
        ) : tab === 'search' ? (
          /* TV On-Screen Keyboard Search (Netflix TV style) */
          <div className="tv-search-layout">
            <div>
              <button
                type="button"
                data-tv-focus="true"
                className="tv-btn"
                style={{ width: '100%', height: 42, fontSize: 14, marginBottom: 12, background: 'transparent', border: '1.5px solid rgba(255,255,255,0.28)' }}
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
                {(searchResQuery.data?.results?.length
                  ? searchResQuery.data.results.slice(0, 7).map((r) => r.title)
                  : (homeQuery.data?.rows[0]?.items ?? []).slice(0, 7).map((r) => r.title)
                ).map((title) => (
                  <button
                    key={title}
                    type="button"
                    data-tv-focus="true"
                    className="tv-suggest-btn"
                    onClick={() => setSearchQuery(title)}
                  >
                    {title}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <h1 style={{ margin: '0 0 18px', fontSize: 28, fontWeight: 700, minHeight: 36 }}>
                {searchQuery || <span style={{ color: 'var(--text-muted)', fontSize: 20 }}>{copy.search.placeholder}</span>}
              </h1>
              <div className="tv-search-grid">
                {(searchResQuery.data?.results ?? homeQuery.data?.featured ?? []).map((m) => renderCard(m, true))}
              </div>
            </div>
          </div>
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
              onClick={() => {
                window.location.href = '/';
              }}
            >
              Switch to Standard / Mobile View
            </button>
          </div>
        )}
      </main>

      {/* Fullscreen TV Player */}
      {playerTarget && (
        <VideoPlayerModal
          media={playerTarget.detail}
          playback={playbackQuery.data}
          loading={playbackQuery.isLoading}
          season={playerTarget.season}
          episode={playerTarget.episode}
          episodeTitle={playerTarget.episodeTitle}
          stillPath={playerTarget.stillPath}
          startFullscreen
          onClose={() => setPlayerTarget(null)}
        />
      )}

      {/* Fullscreen Live TV Player */}
      {activeLiveChannel && (
        <LiveTvPlayerModal
          channel={activeLiveChannel}
          onClose={() => setActiveLiveChannel(null)}
          onPrev={() => {
            const list = liveQuery.data?.channels ?? [];
            const idx = list.findIndex((c) => c.id === activeLiveChannel.id);
            if (idx > 0) setActiveLiveChannel(list[idx - 1]);
          }}
          onNext={() => {
            const list = liveQuery.data?.channels ?? [];
            const idx = list.findIndex((c) => c.id === activeLiveChannel.id);
            if (idx >= 0 && idx + 1 < list.length) setActiveLiveChannel(list[idx + 1]);
          }}
        />
      )}
    </div>
  );
}
