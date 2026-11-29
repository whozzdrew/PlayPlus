import Hls from 'hls.js';
import { motion } from 'motion/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { EpgProgram, LiveChannel } from '@/lib/liveTv';
import { ArrowLeftIcon, CloseIcon, FullscreenIcon, PauseIcon, PlayIcon, VolumeIcon } from './Icons';

interface LiveTvPlayerModalProps {
  channel: LiveChannel;
  currentProgram?: EpgProgram | null;
  onClose: () => void;
  onPrev?: () => void;
  onNext?: () => void;
}

export function LiveTvPlayerModal({ channel, currentProgram = null, onClose, onPrev, onNext }: LiveTvPlayerModalProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [muted, setMuted] = useState(false);
  const [playing, setPlaying] = useState(true);
  const [status, setStatus] = useState<'loading' | 'playing' | 'error'>('loading');
  const [hudVisible, setHudVisible] = useState(true);
  const hudTimerRef = useRef<number | null>(null);

  const bumpHud = useCallback(() => {
    setHudVisible(true);
    if (hudTimerRef.current) window.clearTimeout(hudTimerRef.current);
    hudTimerRef.current = window.setTimeout(() => setHudVisible(false), 4000);
  }, []);

  useEffect(() => {
    bumpHud();
    const wake = () => bumpHud();
    window.addEventListener('keydown', wake, true);
    window.addEventListener('mousemove', wake);
    window.addEventListener('pointerdown', wake);
    return () => {
      if (hudTimerRef.current) window.clearTimeout(hudTimerRef.current);
      window.removeEventListener('keydown', wake, true);
      window.removeEventListener('mousemove', wake);
      window.removeEventListener('pointerdown', wake);
    };
  }, [bumpHud]);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      v.play().catch(() => undefined);
    } else {
      v.pause();
    }
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const kc = e.keyCode;
      if (e.key === 'Escape' || e.key === 'Backspace' || e.key === 'GoBack' || e.key === 'BrowserBack' || kc === 4 || kc === 10009) {
        e.preventDefault();
        e.stopImmediatePropagation();
        onClose();
      } else if (e.key === ' ' || e.key === 'MediaPlayPause' || e.key === 'PlayPause' || kc === 85 || kc === 179) {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'f' || e.key === 'F') {
        if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
        else containerRef.current?.requestFullscreen().catch(() => undefined);
      } else if (e.key === 'm' || e.key === 'M') {
        if (videoRef.current) {
          videoRef.current.muted = !videoRef.current.muted;
          setMuted(videoRef.current.muted);
        }
      } else if (e.key === 'ChannelUp') {
        onPrev?.();
      } else if (e.key === 'ChannelDown') {
        onNext?.();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose, onNext, onPrev, togglePlay]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    setStatus('loading');
    let hls: Hls | null = null;

    const startPlay = () => {
      video
        .play()
        .then(() => setStatus('playing'))
        .catch(() => setStatus('playing'));
    };

    if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = channel.url;
      video.addEventListener('loadedmetadata', startPlay, { once: true });
      video.addEventListener('error', () => setStatus('error'), { once: true });
    } else if (Hls.isSupported()) {
      hls = new Hls({ enableWorker: true, lowLatencyMode: true });
      hls.loadSource(channel.url);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, startPlay);
      hls.on(Hls.Events.ERROR, (_e, data) => {
        if (data.fatal) setStatus('error');
      });
    } else {
      setStatus('error');
    }

    return () => {
      try {
        video.pause();
        video.removeAttribute('src');
        video.load();
      } catch {
        // ignore cleanup error
      }
      if (hls) hls.destroy();
    };
  }, [channel.url]);

  const toggleMute = () => {
    if (!videoRef.current) return;
    videoRef.current.muted = !videoRef.current.muted;
    setMuted(videoRef.current.muted);
  };

  const toggleFullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
    else containerRef.current?.requestFullscreen().catch(() => undefined);
  };

  return (
    <motion.div
      ref={containerRef}
      className={`pp-modal-backdrop is-fullscreen ${!hudVisible && status !== 'error' ? 'is-hud-hidden' : ''}`}
      data-tv-scope="true"
      role="dialog"
      aria-modal="true"
      aria-label={channel.name}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
    >
      <header className="pp-player-header">
        <button type="button" data-tv-focus="true" data-tv-autofocus="true" className="pp-icon-btn" onClick={onClose} aria-label="Back">
          <ArrowLeftIcon />
        </button>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flex: 1, minWidth: 0 }}>
          {channel.logo && (
            <img
              src={channel.logo}
              alt={channel.name}
              style={{ width: 32, height: 32, objectFit: 'contain', borderRadius: 6, background: '#14151a', padding: 3 }}
            />
          )}
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 15, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {channel.name}
              </span>
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  padding: '2px 8px',
                  borderRadius: 999,
                  background: 'rgba(229, 91, 91, 0.2)',
                  color: '#ff6b6b',
                  fontSize: 10.5,
                  fontWeight: 700,
                  letterSpacing: '0.06em',
                }}
              >
                <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#ff5252' }} />
                LIVE
              </span>
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {currentProgram
                ? `${currentProgram.title} · ${new Date(currentProgram.start).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} – ${new Date(currentProgram.stop).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
                : channel.category}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {onPrev && (
            <button type="button" data-tv-focus="true" className="pp-btn-secondary pp-btn-sm" onClick={onPrev}>
              Prev
            </button>
          )}
          {onNext && (
            <button type="button" data-tv-focus="true" className="pp-btn-secondary pp-btn-sm" onClick={onNext}>
              Next
            </button>
          )}
          <button type="button" data-tv-focus="true" className="pp-icon-btn" onClick={togglePlay} aria-label="Play or pause">
            {playing ? <PauseIcon /> : <PlayIcon />}
          </button>
          <button type="button" data-tv-focus="true" className="pp-icon-btn" onClick={toggleMute} aria-label="Mute">
            <VolumeIcon muted={muted} />
          </button>
          <button type="button" data-tv-focus="true" className="pp-icon-btn" onClick={toggleFullscreen} aria-label="Fullscreen">
            <FullscreenIcon />
          </button>
          <button type="button" data-tv-focus="true" className="pp-icon-btn" onClick={onClose} aria-label="Close">
            <CloseIcon />
          </button>
        </div>
      </header>

      <div className="pp-player-stage" style={{ flex: 1 }}>
        <video
          ref={videoRef}
          playsInline
          autoPlay
          onClick={togglePlay}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          style={{ width: '100%', height: '100%', background: '#000', cursor: 'pointer' }}
        />

        {status === 'loading' && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'rgba(0,0,0,0.65)',
              color: 'var(--text-silver)',
              fontSize: 15,
              pointerEvents: 'none',
            }}
          >
            Connecting live stream…
          </div>
        )}

        {status === 'error' && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 14,
              background: 'rgba(0,0,0,0.86)',
              textAlign: 'center',
              padding: 24,
            }}
          >
            <div style={{ fontSize: 17, fontWeight: 700 }}>Channel stream temporarily offline</div>
            <div style={{ display: 'flex', gap: 10 }}>
              {onNext && (
                <button type="button" data-tv-focus="true" data-tv-autofocus="true" className="pp-btn-primary pp-btn-sm" onClick={onNext}>
                  Next Channel
                </button>
              )}
              <button
                type="button"
                data-tv-focus="true"
                data-tv-autofocus={!onNext ? 'true' : undefined}
                className="pp-btn-secondary pp-btn-sm"
                onClick={onClose}
              >
                Back to Channels
              </button>
            </div>
          </div>
        )}
      </div>
    </motion.div>
  );
}
