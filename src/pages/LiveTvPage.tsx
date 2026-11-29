import { useQuery } from '@tanstack/react-query';
import Hls from 'hls.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import { FullscreenIcon, GlobeIcon, PlayIcon, SearchIcon } from '@/components/Icons';
import { LiveTvPlayerModal } from '@/components/LiveTvPlayerModal';
import {
  detectIpCountry,
  fetchLiveChannels,
  LIVE_CATEGORIES,
  LIVE_COUNTRIES,
  type LiveChannel,
} from '@/lib/liveTv';
import { useAuth } from '@/state/AuthContext';

export function LiveTvPage() {
  const { lang } = useAuth();
  const [country, setCountry] = useState<string | null>(null);
  const [detectedName, setDetectedName] = useState<string | null>(null);
  const [category, setCategory] = useState<string>('All');
  const [filterText, setFilterText] = useState<string>('');
  const [selectedChannel, setSelectedChannel] = useState<LiveChannel | null>(null);
  const [fullscreenChannel, setFullscreenChannel] = useState<LiveChannel | null>(null);
  const [previewStatus, setPreviewStatus] = useState<'idle' | 'loading' | 'playing' | 'offline'>('idle');

  const previewVideoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    let mounted = true;
    detectIpCountry().then((geo) => {
      if (!mounted) return;
      const supported = LIVE_COUNTRIES.some((c) => c.code === geo.code);
      setCountry(supported ? geo.code : 'US');
      setDetectedName(geo.name);
    });
    return () => {
      mounted = false;
    };
  }, []);

  const channelsQuery = useQuery({
    queryKey: ['live-tv-v2', country],
    enabled: Boolean(country),
    queryFn: () => fetchLiveChannels(country!),
    staleTime: 10 * 60 * 1000,
  });

  const allChannels = useMemo(() => channelsQuery.data?.channels ?? [], [channelsQuery.data?.channels]);

  const filteredChannels = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    return allChannels.filter((c) => {
      if (category !== 'All' && c.category !== category) return false;
      if (q && !c.name.toLowerCase().includes(q) && !String(c.number).includes(q)) return false;
      return true;
    });
  }, [allChannels, category, filterText]);

  // Auto-select first channel in list for the inline Megacable preview
  const activePreview = selectedChannel ?? filteredChannels[0] ?? null;

  useEffect(() => {
    const video = previewVideoRef.current;
    if (!video || !activePreview || fullscreenChannel) return;
    setPreviewStatus('loading');
    let hls: Hls | null = null;

    const onPlay = () => {
      video
        .play()
        .then(() => setPreviewStatus('playing'))
        .catch(() => setPreviewStatus('playing'));
    };

    if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = activePreview.url;
      video.addEventListener('loadedmetadata', onPlay, { once: true });
      video.addEventListener('error', () => setPreviewStatus('offline'), { once: true });
    } else if (Hls.isSupported()) {
      hls = new Hls({ enableWorker: true, lowLatencyMode: true });
      hls.loadSource(activePreview.url);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, onPlay);
      hls.on(Hls.Events.ERROR, (_e, data) => {
        if (data.fatal) setPreviewStatus('offline');
      });
    } else {
      setPreviewStatus('offline');
    }

    return () => {
      if (hls) hls.destroy();
    };
  }, [activePreview, fullscreenChannel]);

  const activeIndex = fullscreenChannel
    ? filteredChannels.findIndex((c) => c.id === fullscreenChannel.id)
    : -1;

  return (
    <div className="pp-page-pad">
      <div className="pp-page-header">
        <div>
          <h1 className="pp-page-title">{lang === 'es' ? 'Guía TV en Vivo' : 'Live TV Guide'}</h1>
          {detectedName && (
            <p style={{ margin: '6px 0 0', fontSize: 13, color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 6 }}>
              <GlobeIcon style={{ width: 14, height: 14 }} />
              <span>
                {lang === 'es' ? 'Región por IP:' : 'IP Region:'} <strong>{detectedName}</strong>
              </span>
            </p>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <select
            className="pp-select"
            aria-label="Region"
            value={country ?? 'US'}
            onChange={(e) => {
              setCountry(e.target.value);
              setCategory('All');
              setSelectedChannel(null);
            }}
          >
            {LIVE_COUNTRIES.map((c) => (
              <option key={c.code} value={c.code}>
                {c.name} ({c.code})
              </option>
            ))}
          </select>

          <div style={{ position: 'relative', width: 240 }}>
            <SearchIcon
              style={{
                position: 'absolute',
                left: 12,
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--text-muted)',
                width: 15,
                height: 15,
              }}
            />
            <input
              type="search"
              className="pp-input"
              style={{ height: 36, paddingLeft: 34, borderRadius: 999, fontSize: 13 }}
              placeholder={lang === 'es' ? 'Buscar canal o número…' : 'Search channel or #…'}
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
            />
          </div>
        </div>
      </div>

      {!country || channelsQuery.isLoading ? (
        <div className="pp-skeleton" style={{ height: 420 }} />
      ) : (
        <div className="epg-shell">
          {/* Left Megacable Category Rail */}
          <aside className="epg-categories" aria-label="Channel categories">
            {LIVE_CATEGORIES.map((cat) => {
              const count =
                cat.id === 'All'
                  ? allChannels.length
                  : allChannels.filter((c) => c.category === cat.id).length;
              return (
                <button
                  key={cat.id}
                  type="button"
                  className={`epg-cat-btn ${category === cat.id ? 'is-active' : ''}`}
                  onClick={() => {
                    setCategory(cat.id);
                    setSelectedChannel(null);
                  }}
                >
                  <span>{cat[lang]}</span>
                  <span style={{ fontSize: 11.5, opacity: 0.7 }}>{count}</span>
                </button>
              );
            })}
          </aside>

          {/* Right: Inline Live Preview + Numbered Megacable Channel List */}
          <div className="epg-main">
            {activePreview && (
              <div className="epg-preview">
                <div className="epg-preview-video">
                  <video
                    ref={previewVideoRef}
                    playsInline
                    muted
                    autoPlay
                    style={{ width: '100%', height: '100%', objectFit: 'contain' }}
                  />
                  {previewStatus === 'offline' && (
                    <div
                      style={{
                        position: 'absolute',
                        inset: 0,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        background: 'rgba(0,0,0,0.8)',
                        fontSize: 12.5,
                        color: 'var(--text-secondary)',
                      }}
                    >
                      {lang === 'es' ? 'Señal no disponible en este canal' : 'Channel stream offline'}
                    </div>
                  )}
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span className="pp-badge">CH {activePreview.number}</span>
                    <span
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        color: previewStatus === 'offline' ? '#e55b5b' : '#5ac489',
                        letterSpacing: '0.06em',
                      }}
                    >
                      {previewStatus === 'offline' ? 'OFFLINE' : '● EN VIVO'}
                    </span>
                  </div>
                  <h2 style={{ margin: 0, fontSize: 22, fontWeight: 800 }}>{activePreview.name}</h2>
                  <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>{activePreview.category}</div>
                  <div style={{ display: 'flex', gap: 10, marginTop: 4 }}>
                    <button
                      type="button"
                      className="pp-btn-primary pp-btn-sm"
                      onClick={() => setFullscreenChannel(activePreview)}
                    >
                      <FullscreenIcon style={{ width: 15, height: 15 }} />
                      <span>{lang === 'es' ? 'Ver en pantalla completa' : 'Watch Fullscreen'}</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            <div className="epg-list">
              {filteredChannels.length === 0 ? (
                <div className="pp-empty" style={{ border: 'none' }}>
                  {lang === 'es' ? 'No se encontraron canales.' : 'No channels found.'}
                </div>
              ) : (
                filteredChannels.map((ch) => {
                  const isSelected = activePreview?.id === ch.id;
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      className={`epg-row ${isSelected ? 'is-active' : ''}`}
                      onClick={() => setSelectedChannel(ch)}
                      onDoubleClick={() => setFullscreenChannel(ch)}
                    >
                      <span className="epg-ch-num">{ch.number}</span>
                      <span className="epg-ch-logo">
                        {ch.logo ? (
                          <img src={ch.logo} alt={ch.name} loading="lazy" />
                        ) : (
                          <PlayIcon style={{ width: 12, height: 12, color: 'var(--text-muted)' }} />
                        )}
                      </span>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 14, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {ch.name}
                        </div>
                        <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{ch.category}</div>
                      </div>
                      <span
                        className="pp-btn-secondary pp-btn-sm"
                        style={{ height: 30, fontSize: 12 }}
                        onClick={(e) => {
                          e.stopPropagation();
                          setFullscreenChannel(ch);
                        }}
                      >
                        {lang === 'es' ? 'Ver' : 'Watch'}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {fullscreenChannel && (
        <LiveTvPlayerModal
          channel={fullscreenChannel}
          onClose={() => setFullscreenChannel(null)}
          onPrev={
            activeIndex > 0
              ? () => setFullscreenChannel(filteredChannels[activeIndex - 1])
              : undefined
          }
          onNext={
            activeIndex >= 0 && activeIndex + 1 < filteredChannels.length
              ? () => setFullscreenChannel(filteredChannels[activeIndex + 1])
              : undefined
          }
        />
      )}
    </div>
  );
}
