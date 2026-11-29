import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { GlobeIcon, PlayIcon, SearchIcon } from '@/components/Icons';
import { LiveTvPlayerModal } from '@/components/LiveTvPlayerModal';
import { detectIpCountry, fetchLiveChannels, LIVE_COUNTRIES, type LiveChannel } from '@/lib/liveTv';
import { useAuth } from '@/state/AuthContext';

export function LiveTvPage() {
  const { lang } = useAuth();
  const [country, setCountry] = useState<string | null>(null);
  const [detectedName, setDetectedName] = useState<string | null>(null);
  const [category, setCategory] = useState<string>('All');
  const [filterText, setFilterText] = useState<string>('');
  const [activeChannel, setActiveChannel] = useState<LiveChannel | null>(null);

  // Auto-detect region from IP on mount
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
    queryKey: ['live-tv', country],
    enabled: Boolean(country),
    queryFn: () => fetchLiveChannels(country!),
    staleTime: 10 * 60 * 1000,
  });

  const filteredChannels = useMemo(() => {
    const list = channelsQuery.data?.channels ?? [];
    const q = filterText.trim().toLowerCase();
    return list.filter((c) => {
      if (category !== 'All' && c.category !== category) return false;
      if (q && !c.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [category, channelsQuery.data?.channels, filterText]);

  const activeIndex = activeChannel ? filteredChannels.findIndex((c) => c.id === activeChannel.id) : -1;

  return (
    <div className="pp-page-pad">
      <div className="pp-page-header">
        <div>
          <h1 className="pp-page-title">{lang === 'es' ? 'TV en Vivo' : 'Live TV'}</h1>
          {detectedName && (
            <p style={{ margin: '6px 0 0', fontSize: 13, color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 6 }}>
              <GlobeIcon style={{ width: 14, height: 14 }} />
              <span>
                {lang === 'es' ? 'Región detectada por IP:' : 'IP-detected region:'} <strong>{detectedName}</strong>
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
            }}
          >
            {LIVE_COUNTRIES.map((c) => (
              <option key={c.code} value={c.code}>
                {c.name} ({c.code})
              </option>
            ))}
          </select>

          <div style={{ position: 'relative', width: 220 }}>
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
              placeholder={lang === 'es' ? 'Filtrar canales…' : 'Filter channels…'}
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
            />
          </div>
        </div>
      </div>

      {/* Category pills */}
      <div style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 14, marginBottom: 18 }}>
        {(channelsQuery.data?.categories ?? ['All']).slice(0, 14).map((cat) => (
          <button
            key={cat}
            type="button"
            className={`pp-seg-btn ${category === cat ? 'is-active' : ''}`}
            style={{
              background: category === cat ? '#ffffff' : 'var(--bg-surface)',
              color: category === cat ? '#000000' : 'var(--text-secondary)',
              border: '1px solid var(--border-subtle)',
              flexShrink: 0,
            }}
            onClick={() => setCategory(cat)}
          >
            {cat}
          </button>
        ))}
      </div>

      {!country || channelsQuery.isLoading ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 14 }}>
          {Array.from({ length: 12 }).map((_, i) => (
            <div key={i} className="pp-skeleton" style={{ height: 110 }} />
          ))}
        </div>
      ) : channelsQuery.isError ? (
        <div className="pp-empty">
          <p>{lang === 'es' ? 'No se pudieron cargar los canales de esta región.' : 'Could not load channels for this region.'}</p>
        </div>
      ) : filteredChannels.length === 0 ? (
        <div className="pp-empty">
          {lang === 'es' ? 'No hay canales disponibles con este filtro.' : 'No channels match your filter.'}
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 14 }}>
          {filteredChannels.map((ch) => (
            <button
              key={ch.id}
              type="button"
              onClick={() => setActiveChannel(ch)}
              className="pp-panel"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 14,
                padding: 14,
                textAlign: 'left',
                transition: 'transform 160ms ease, border-color 160ms ease',
              }}
            >
              <div
                style={{
                  width: 54,
                  height: 54,
                  borderRadius: 10,
                  background: '#08090c',
                  border: '1px solid var(--border-subtle)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  overflow: 'hidden',
                  flexShrink: 0,
                  padding: 6,
                }}
              >
                {ch.logo ? (
                  <img src={ch.logo} alt={ch.name} loading="lazy" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
                ) : (
                  <PlayIcon style={{ color: 'var(--text-muted)' }} />
                )}
              </div>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontSize: 14, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {ch.name}
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 3, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#5ac489' }} />
                  <span>{ch.category}</span>
                </div>
              </div>
            </button>
          ))}
        </div>
      )}

      {activeChannel && (
        <LiveTvPlayerModal
          channel={activeChannel}
          onClose={() => setActiveChannel(null)}
          onPrev={
            activeIndex > 0
              ? () => setActiveChannel(filteredChannels[activeIndex - 1])
              : undefined
          }
          onNext={
            activeIndex >= 0 && activeIndex + 1 < filteredChannels.length
              ? () => setActiveChannel(filteredChannels[activeIndex + 1])
              : undefined
          }
        />
      )}
    </div>
  );
}
