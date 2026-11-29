import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  checkStreamAlive,
  detectIpCountry,
  fetchCountryEpg,
  fetchLiveChannels,
  getChannelPrograms,
  LIVE_CATEGORIES,
  LIVE_COUNTRIES,
  sortChannelsByStatus,
  type ChannelStatus,
  type LiveChannel,
} from '@/lib/liveTv';
import { useAuth } from '@/state/AuthContext';
import { useDpadNavigation } from '@/tv/useDpadNavigation';
import { ArrowLeftIcon, PlayIcon, SearchIcon } from './Icons';
import { LiveTvPlayerModal } from './LiveTvPlayerModal';

const KBD_KEYS = [
  'a', 'b', 'c', 'd', 'e', 'f',
  'g', 'h', 'i', 'j', 'k', 'l',
  'm', 'n', 'o', 'p', 'q', 'r',
  's', 't', 'u', 'v', 'w', 'x',
  'y', 'z', '1', '2', '3', '4',
  '5', '6', '7', '8', '9', '0',
];

function formatTimeSlot(date: Date): string {
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function formatDateHeading(date: Date, lang: 'es' | 'en'): string {
  return date
    .toLocaleDateString(lang === 'es' ? 'es-MX' : 'en-US', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    })
    .toUpperCase();
}

export function GuiaTvView({ onExit }: { onExit: () => void }) {
  const { lang, activeProfile, user } = useAuth();
  const [country, setCountry] = useState<string | null>(null);
  const [detectedName, setDetectedName] = useState<string | null>(null);
  const [category, setCategory] = useState<string>('All');
  const [searchText, setSearchText] = useState<string>('');
  const [searchOpen, setSearchOpen] = useState<boolean>(false);
  const [regionOpen, setRegionOpen] = useState<boolean>(false);
  const [activeChannel, setActiveChannel] = useState<LiveChannel | null>(null);
  const [confirmExitOpen, setConfirmExitOpen] = useState<boolean>(false);
  const [statusMap, setStatusMap] = useState<Record<string, ChannelStatus>>({});
  const [now, setNow] = useState<Date>(() => new Date());

  // Live clock
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(t);
  }, []);

  // IP region detection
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
    queryKey: ['guia-tv', country],
    enabled: Boolean(country),
    queryFn: () => fetchLiveChannels(country!),
    staleTime: 10 * 60 * 1000,
  });

  const epgQuery = useQuery({
    queryKey: ['guia-epg', country],
    enabled: Boolean(country),
    queryFn: () => fetchCountryEpg(country!),
    staleTime: 30 * 60 * 1000,
  });

  // Background health probe: active channels float to the top, inactive sink to the bottom
  useEffect(() => {
    const list = channelsQuery.data?.channels;
    if (!list?.length) return;
    let cancelled = false;
    setStatusMap({});

    const probeAll = async () => {
      const batchSize = 4;
      const toProbe = list.slice(0, 80);
      for (let i = 0; i < toProbe.length && !cancelled; i += batchSize) {
        const batch = toProbe.slice(i, i + batchSize);
        const results = await Promise.all(
          batch.map(async (ch) => ({
            id: ch.id,
            alive: await checkStreamAlive(ch.url),
          })),
        );
        if (cancelled) return;
        setStatusMap((prev) => {
          const next = { ...prev };
          for (const r of results) {
            next[r.id] = r.alive ? 'active' : 'inactive';
          }
          return next;
        });
        await new Promise((r) => window.setTimeout(r, 220));
      }
    };

    probeAll();
    return () => {
      cancelled = true;
    };
  }, [channelsQuery.data?.channels]);

  const sortedChannels = useMemo(() => {
    const base = (channelsQuery.data?.channels ?? []).map((ch) => ({
      ...ch,
      status: statusMap[ch.id] ?? ch.status,
    }));
    return sortChannelsByStatus(base, epgQuery.data, now.getTime());
  }, [channelsQuery.data?.channels, epgQuery.data, now, statusMap]);

  const visibleChannels = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return sortedChannels.filter((c) => {
      if (category !== 'All' && c.category !== category) return false;
      if (q && !c.name.toLowerCase().includes(q) && !String(c.number).padStart(4, '0').includes(q)) return false;
      return true;
    });
  }, [category, searchText, sortedChannels]);

  // Back / Esc handler -> show confirmation popup!
  const handleBackRequest = useCallback(() => {
    if (activeChannel) {
      setActiveChannel(null);
      return;
    }
    if (regionOpen) {
      setRegionOpen(false);
      return;
    }
    if (searchOpen) {
      setSearchOpen(false);
      return;
    }
    setConfirmExitOpen((open) => !open);
  }, [activeChannel, regionOpen, searchOpen]);

  useDpadNavigation(
    handleBackRequest,
    `guia-${Boolean(activeChannel)}-${confirmExitOpen}-${regionOpen}-${searchOpen}-${category}`,
  );

  // Timeline slots (current half-hour + 4 slots)
  const slots = useMemo(() => {
    const start = new Date(now);
    start.setMinutes(start.getMinutes() < 30 ? 0 : 30, 0, 0);
    return Array.from({ length: 5 }, (_, i) => new Date(start.getTime() + i * 30 * 60_000));
  }, [now]);

  const displayName = activeProfile?.name || user?.email?.split('@')[0] || 'Play+';
  const activeIndex = activeChannel ? visibleChannels.findIndex((c) => c.id === activeChannel.id) : -1;

  return (
    <div
      data-tv-scope="true"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 65,
        background: 'linear-gradient(160deg, #0b0e14 0%, #050608 55%, #000000 100%)',
        color: '#ffffff',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
      }}
    >
      {/* Top Megacable-style Header */}
      <header
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '20px 36px 12px',
          gap: 16,
          flexWrap: 'wrap',
          borderBottom: '1px solid rgba(255,255,255,0.08)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          <button
            type="button"
            data-tv-focus="true"
            className="pp-icon-btn"
            onClick={() => setConfirmExitOpen(true)}
            aria-label="Exit GUIA TV"
          >
            <ArrowLeftIcon />
          </button>
          <h1 style={{ margin: 0, fontSize: 30, fontWeight: 800, letterSpacing: '-0.02em' }}>GUIA TV</h1>
          {detectedName && (
            <span className="pp-badge" style={{ fontSize: 12 }}>
              {detectedName}
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <button
            type="button"
            data-tv-focus="true"
            data-tv-key="guia-region-btn"
            className={`tv-btn ${regionOpen ? 'is-primary' : ''}`}
            style={{ height: 38, padding: '0 16px', fontSize: 13.5 }}
            onClick={() => setRegionOpen((o) => !o)}
          >
            <span>
              {LIVE_COUNTRIES.find((c) => c.code === (country ?? 'US'))?.name ?? country ?? 'US'} ({country ?? 'US'}) ▾
            </span>
          </button>

          <button
            type="button"
            data-tv-focus="true"
            data-tv-key="guia-search-btn"
            className={`tv-btn ${searchOpen ? 'is-primary' : ''}`}
            style={{ height: 38, padding: '0 16px', fontSize: 13.5 }}
            onClick={() => setSearchOpen((o) => !o)}
          >
            <SearchIcon />
            <span>{lang === 'es' ? 'Buscar canal' : 'Find Channel'}</span>
          </button>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, paddingLeft: 8 }}>
            <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-silver)' }}>{displayName}</span>
            <span className="pp-avatar-btn" style={{ width: 32, height: 32, fontSize: 12 }}>
              {displayName[0]?.toUpperCase() ?? 'P'}
            </span>
            <span style={{ fontSize: 16, fontWeight: 700, fontVariantNumeric: 'tabular-nums', marginLeft: 6 }}>
              {now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </span>
          </div>
        </div>
      </header>

      {/* Category Filter Strip */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '10px 36px',
          overflowX: 'auto',
          borderBottom: '1px solid rgba(255,255,255,0.08)',
          flexShrink: 0,
        }}
      >
        {LIVE_CATEGORIES.map((cat) => (
          <button
            key={cat.id}
            type="button"
            data-tv-focus="true"
            data-tv-key={`cat-${cat.id}`}
            className={`tv-btn ${category === cat.id ? 'is-primary' : ''}`}
            style={{ height: 34, padding: '0 14px', fontSize: 13, flexShrink: 0 }}
            onClick={() => setCategory(cat.id)}
          >
            {cat[lang]}
          </button>
        ))}
      </div>

      {/* Optional On-Screen Channel Search Keyboard */}
      {searchOpen && (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '320px 1fr',
            gap: 24,
            padding: '16px 36px',
            background: '#090b0f',
            borderBottom: '1px solid rgba(255,255,255,0.12)',
            flexShrink: 0,
          }}
        >
          <div>
            <div className="tv-kbd-top">
              <button type="button" data-tv-focus="true" className="tv-key" onClick={() => setSearchText((q) => q + ' ')}>
                ␣
              </button>
              <button type="button" data-tv-focus="true" className="tv-key" onClick={() => setSearchText((q) => q.slice(0, -1))}>
                ⌫
              </button>
            </div>
            <div className="tv-kbd-grid">
              {KBD_KEYS.map((k) => (
                <button
                  key={`g-k-${k}`}
                  type="button"
                  data-tv-focus="true"
                  className="tv-key"
                  style={{ height: 36, fontSize: 14 }}
                  onClick={() => setSearchText((q) => q + k)}
                >
                  {k}
                </button>
              ))}
            </div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 10 }}>
            <input
              type="text"
              className="pp-input"
              style={{ maxWidth: 380 }}
              placeholder={lang === 'es' ? 'Nombre o número de canal…' : 'Channel name or number…'}
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
            />
            <div style={{ display: 'flex', gap: 10 }}>
              <button type="button" data-tv-focus="true" className="tv-btn" style={{ height: 36, fontSize: 13 }} onClick={() => setSearchText('')}>
                {lang === 'es' ? 'Limpiar' : 'Clear'}
              </button>
              <button type="button" data-tv-focus="true" className="tv-btn" style={{ height: 36, fontSize: 13 }} onClick={() => setSearchOpen(false)}>
                {lang === 'es' ? 'Listo' : 'Done'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Date + Timeline Header (Megacable Xview style) */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: '210px repeat(5, minmax(0, 1fr))',
          padding: '10px 36px 8px',
          alignItems: 'end',
          borderBottom: '1px solid rgba(255,255,255,0.12)',
          flexShrink: 0,
        }}
      >
        <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-silver)', letterSpacing: '0.04em' }}>
          {formatDateHeading(now, lang)}
        </div>
        {slots.map((s, idx) => (
          <div
            key={idx}
            style={{
              fontSize: 13,
              fontWeight: idx === 0 ? 700 : 500,
              color: idx === 0 ? '#ffffff' : 'var(--text-secondary)',
              paddingLeft: 10,
              borderLeft: '1px solid rgba(255,255,255,0.12)',
            }}
          >
            {formatTimeSlot(s)}
          </div>
        ))}
      </div>

      {/* Scrollable EPG Channel Rows */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '8px 36px 28px' }}>
        {!country || channelsQuery.isLoading ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 12 }}>
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="pp-skeleton" style={{ height: 68 }} />
            ))}
          </div>
        ) : visibleChannels.length === 0 ? (
          <div className="pp-empty" style={{ marginTop: 20 }}>
            {lang === 'es' ? 'No se encontraron canales.' : 'No channels found.'}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {visibleChannels.slice(0, 100).map((ch, idx) => {
              const isInactive = ch.status === 'inactive';
              const isActive = ch.status === 'active';
              const slot0 = formatTimeSlot(slots[0]);
              const slot1 = formatTimeSlot(slots[1]);
              const slot2 = formatTimeSlot(slots[2]);
              const slot3 = formatTimeSlot(slots[3]);
              const { current, next } = getChannelPrograms(epgQuery.data, ch, now.getTime());
              const pct =
                current && current.stop > current.start
                  ? Math.min(100, Math.max(2, ((now.getTime() - current.start) / (current.stop - current.start)) * 100))
                  : 0;

              return (
                <button
                  key={ch.id}
                  type="button"
                  data-tv-focus="true"
                  data-tv-key={`ch-${ch.id}`}
                  data-tv-autofocus={idx === 0 ? 'true' : undefined}
                  onClick={() => setActiveChannel(ch)}
                  className="epg-xview-row"
                  style={{
                    opacity: isInactive ? 0.48 : 1,
                  }}
                >
                  {/* Left: 4-digit channel number + logo + live dot */}
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      paddingRight: 12,
                      borderRight: '1px solid rgba(255,255,255,0.12)',
                    }}
                  >
                    <span style={{ fontSize: 15, fontWeight: 800, fontVariantNumeric: 'tabular-nums', color: 'var(--text-silver)', width: 44 }}>
                      {String(ch.number).padStart(4, '0')}
                    </span>
                    <div
                      style={{
                        width: 50,
                        height: 34,
                        borderRadius: 6,
                        background: '#14161c',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        padding: 3,
                        overflow: 'hidden',
                        flexShrink: 0,
                      }}
                    >
                      {ch.logo ? (
                        <img src={ch.logo} alt={ch.name} loading="lazy" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
                      ) : (
                        <PlayIcon style={{ width: 12, height: 12 }} />
                      )}
                    </div>
                    <span
                      title={ch.status}
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: '50%',
                        flexShrink: 0,
                        background: isActive ? '#5ac489' : isInactive ? '#e55b5b' : '#a1a6b3',
                      }}
                    />
                  </div>

                  {/* Block 1: Current Program (Megacable Xview style: show title + schedule + progress bar) */}
                  <div className="epg-xview-cell is-now">
                    <div style={{ fontSize: 14, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {current ? current.title : ch.name}
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 3, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {current
                        ? `${ch.name} · ${formatTimeSlot(new Date(current.start))} – ${formatTimeSlot(new Date(current.stop))}`
                        : `${ch.category} · ${slot0} – ${slot2}`}
                    </div>
                    {current && (
                      <div style={{ marginTop: 5, height: 3, borderRadius: 2, background: 'rgba(255,255,255,0.12)', overflow: 'hidden' }}>
                        <div style={{ width: `${pct}%`, height: '100%', background: '#ffffff' }} />
                      </div>
                    )}
                  </div>

                  {/* Block 2: Up Next */}
                  <div className="epg-xview-cell">
                    <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-silver)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {isInactive
                        ? lang === 'es'
                          ? 'Señal sin respuesta'
                          : 'Stream offline'
                        : next
                          ? next.title
                          : `${ch.name} (${lang === 'es' ? 'En vivo' : 'Live'})`}
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 3 }}>
                      {next
                        ? `${formatTimeSlot(new Date(next.start))} – ${formatTimeSlot(new Date(next.stop))}`
                        : `${slot2} – ${slot3}`}
                    </div>
                  </div>

                  {/* Block 3: Status */}
                  <div className="epg-xview-cell" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ fontSize: 11.5, fontWeight: 700, color: isActive ? '#5ac489' : isInactive ? '#e55b5b' : '#a1a6b3' }}>
                      {isActive
                        ? '● EN VIVO'
                        : isInactive
                          ? '✕ INACTIVO'
                          : `○ ${slot1}`}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* D-pad Friendly Region Picker Modal */}
      {regionOpen && (
        <div
          data-tv-scope="true"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 85,
            background: 'rgba(0,0,0,0.82)',
            backdropFilter: 'blur(12px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 24,
          }}
        >
          <div
            className="pp-panel"
            style={{
              maxWidth: 640,
              width: '100%',
              padding: 26,
              background: '#0d0f14',
              border: '1px solid rgba(255,255,255,0.22)',
              display: 'flex',
              flexDirection: 'column',
              gap: 18,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <h2 style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>
                {lang === 'es' ? 'Seleccionar región / país' : 'Select Region / Country'}
              </h2>
              <button
                type="button"
                data-tv-focus="true"
                className="tv-btn"
                style={{ height: 36, padding: '0 14px', fontSize: 13 }}
                onClick={() => setRegionOpen(false)}
              >
                {lang === 'es' ? 'Cerrar' : 'Close'}
              </button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: 10 }}>
              {LIVE_COUNTRIES.map((c) => (
                <button
                  key={c.code}
                  type="button"
                  data-tv-focus="true"
                  data-tv-autofocus={c.code === (country ?? 'US') ? 'true' : undefined}
                  className={`tv-btn ${c.code === country ? 'is-primary' : ''}`}
                  style={{ height: 42, padding: '0 14px', fontSize: 14, justifyContent: 'space-between' }}
                  onClick={() => {
                    setCountry(c.code);
                    setRegionOpen(false);
                  }}
                >
                  <span>{c.name}</span>
                  <span style={{ opacity: 0.7, fontSize: 12 }}>{c.code}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Exit Confirmation Popup ("¿Seguro que quieres salir de la GUIA TV?") */}
      {confirmExitOpen && (
        <div
          data-tv-scope="true"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 90,
            background: 'rgba(0,0,0,0.8)',
            backdropFilter: 'blur(12px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 24,
          }}
        >
          <div
            className="pp-panel"
            style={{
              maxWidth: 420,
              width: '100%',
              padding: 28,
              textAlign: 'center',
              background: '#0d0f14',
              border: '1px solid rgba(255,255,255,0.22)',
              display: 'flex',
              flexDirection: 'column',
              gap: 20,
            }}
          >
            <h2 style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>
              {lang === 'es'
                ? '¿Seguro que quieres salir de la GUIA TV?'
                : 'Are you sure you want to exit GUIA TV?'}
            </h2>
            <div style={{ display: 'flex', gap: 12, justifyContent: 'center' }}>
              <button
                type="button"
                data-tv-focus="true"
                data-tv-autofocus="true"
                className="tv-btn"
                style={{ height: 42, padding: '0 22px', fontSize: 14 }}
                onClick={() => setConfirmExitOpen(false)}
              >
                {lang === 'es' ? 'Cancelar' : 'Cancel'}
              </button>
              <button
                type="button"
                data-tv-focus="true"
                className="tv-btn is-primary"
                style={{ height: 42, padding: '0 22px', fontSize: 14 }}
                onClick={onExit}
              >
                {lang === 'es' ? 'Confirmar' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Fullscreen Live Channel Player */}
      {activeChannel && (
        <LiveTvPlayerModal
          channel={activeChannel}
          currentProgram={getChannelPrograms(epgQuery.data, activeChannel, now.getTime()).current}
          onClose={() => setActiveChannel(null)}
          onPrev={
            activeIndex > 0
              ? () => setActiveChannel(visibleChannels[activeIndex - 1])
              : undefined
          }
          onNext={
            activeIndex >= 0 && activeIndex + 1 < visibleChannels.length
              ? () => setActiveChannel(visibleChannels[activeIndex + 1])
              : undefined
          }
        />
      )}
    </div>
  );
}
