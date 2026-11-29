import type { MediaDetail, PlaybackResponse, PlaybackSource } from '@shared/types';
import Hls from 'hls.js';
import { useCallback, useEffect, useRef, useState } from 'react';
import { formatDurationSeconds } from '@/lib/media';
import { useAuth } from '@/state/AuthContext';
import { useLibrary } from '@/state/useLibrary';
import { CloseIcon, FullscreenIcon, PauseIcon, PlayIcon, VolumeIcon } from './Icons';

interface VideoPlayerModalProps {
  media: MediaDetail;
  playback: PlaybackResponse | undefined;
  loading: boolean;
  season?: number;
  episode?: number;
  episodeTitle?: string | null;
  stillPath?: string | null;
  startAtSeconds?: number;
  onClose: () => void;
}

const MAX_RETRIES = 6;
const RETRY_SECONDS = 10;

export function VideoPlayerModal({
  media,
  playback,
  loading,
  season = 0,
  episode = 0,
  episodeTitle = null,
  stillPath = null,
  startAtSeconds = 0,
  onClose,
}: VideoPlayerModalProps) {
  const { copy } = useAuth();
  const { saveProgress } = useLibrary();

  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  const sources = playback?.sources ?? [];
  const [activeSourceIndex, setActiveSourceIndex] = useState(0);
  const activeSource: PlaybackSource | null = sources[activeSourceIndex] ?? sources[0] ?? null;

  // Custom playback states
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(startAtSeconds);
  const [duration, setDuration] = useState(0);

  // Retry logic state
  const [retryCount, setRetryCount] = useState(0);
  const [countdown, setCountdown] = useState(RETRY_SECONDS);
  const [isRetrying, setIsRetrying] = useState(false);
  const [hasPermanentError, setHasPermanentError] = useState(false);
  const lastSavedRef = useRef(0);

  const handleSourceFailure = useCallback(() => {
    // If there is another alternative source available, try it first
    if (activeSourceIndex + 1 < sources.length) {
      setActiveSourceIndex((i) => i + 1);
      return;
    }

    // Otherwise initiate retry countdown
    if (retryCount >= MAX_RETRIES) {
      setHasPermanentError(true);
      setIsRetrying(false);
    } else {
      setIsRetrying(true);
      setCountdown(RETRY_SECONDS);
    }
  }, [activeSourceIndex, retryCount, sources.length]);

  // Countdown timer effect
  useEffect(() => {
    if (!isRetrying) return;
    if (countdown > 0) {
      const timer = setTimeout(() => setCountdown((c) => c - 1), 1000);
      return () => clearTimeout(timer);
    } else {
      setIsRetrying(false);
      setRetryCount((r) => r + 1);
      // Reset back to first source for another round
      setActiveSourceIndex(0);
    }
  }, [isRetrying, countdown]);

  const persistProgress = (pos: number, dur: number, completed = false) => {
    if (!activeSource || dur <= 0) return;
    saveProgress.mutate({
      media_type: media.type,
      media_id: media.id,
      season: media.type === 'tv' ? season : 0,
      episode: media.type === 'tv' ? episode : 0,
      position_seconds: Math.floor(pos),
      duration_seconds: Math.floor(dur),
      completed: completed || (dur > 0 && pos / dur > 0.92),
      title: media.title,
      episode_title: episodeTitle,
      poster_path: media.posterPath,
      backdrop_path: media.backdropPath,
      still_path: stillPath,
    });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (!videoRef.current || activeSource?.kind === 'embed') return;
      if (e.key === ' ') {
        e.preventDefault();
        if (videoRef.current.paused) videoRef.current.play().catch(() => undefined);
        else videoRef.current.pause();
      } else if (e.key === 'f' || e.key === 'F') {
        if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
        else containerRef.current?.requestFullscreen().catch(() => undefined);
      } else if (e.key === 'm' || e.key === 'M') {
        videoRef.current.muted = !videoRef.current.muted;
        setMuted(videoRef.current.muted);
      } else if (e.key === 'ArrowRight') {
        videoRef.current.currentTime = Math.min(videoRef.current.duration || 0, videoRef.current.currentTime + 10);
      } else if (e.key === 'ArrowLeft') {
        videoRef.current.currentTime = Math.max(0, videoRef.current.currentTime - 10);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeSource?.kind, onClose]);

  // HLS / MP4 attachment (when active source is direct video)
  useEffect(() => {
    if (!activeSource || activeSource.kind === 'embed' || !videoRef.current) return;
    const video = videoRef.current;
    let hls: Hls | null = null;

    const seekIfNeeded = () => {
      if (startAtSeconds > 10 && Number.isFinite(video.duration) && startAtSeconds < video.duration - 10) {
        video.currentTime = startAtSeconds;
      }
      video.play().catch(() => undefined);
    };

    if (activeSource.kind === 'hls') {
      if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = activeSource.url;
        video.addEventListener('loadedmetadata', seekIfNeeded, { once: true });
        video.addEventListener('error', handleSourceFailure, { once: true });
      } else if (Hls.isSupported()) {
        hls = new Hls({ enableWorker: true });
        hls.loadSource(activeSource.url);
        hls.attachMedia(video);
        hls.on(Hls.Events.MANIFEST_PARSED, seekIfNeeded);
        hls.on(Hls.Events.ERROR, (_e, data) => {
          if (data.fatal) handleSourceFailure();
        });
      } else {
        handleSourceFailure();
      }
    } else {
      video.src = activeSource.url;
      video.addEventListener('loadedmetadata', seekIfNeeded, { once: true });
      video.addEventListener('error', handleSourceFailure, { once: true });
    }

    return () => {
      if (video.duration > 0 && video.currentTime > 5) {
        persistProgress(video.currentTime, video.duration);
      }
      if (hls) hls.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSource?.id, handleSourceFailure]);

  const handleTimeUpdate = () => {
    const v = videoRef.current;
    if (!v) return;
    setCurrentTime(v.currentTime);
    setDuration(v.duration || 0);
    if (v.currentTime - lastSavedRef.current >= 5) {
      lastSavedRef.current = v.currentTime;
      persistProgress(v.currentTime, v.duration || 0);
    }
  };

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) v.play().catch(() => undefined);
    else v.pause();
  };

  const toggleMute = () => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = !v.muted;
    setMuted(v.muted);
  };

  const toggleFullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
    else containerRef.current?.requestFullscreen().catch(() => undefined);
  };

  return (
    <div className="pp-modal-backdrop" role="dialog" aria-modal="true" aria-label={media.title} onClick={onClose}>
      <div
        ref={containerRef}
        className="pp-modal"
        style={{ maxWidth: 1040, overflow: 'hidden', background: '#000' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '14px 18px',
            borderBottom: '1px solid var(--border-subtle)',
            background: '#090a0d',
          }}
        >
          <div>
            <div style={{ fontSize: 15, fontWeight: 700 }}>{media.title}</div>
            {episodeTitle && (
              <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                S{season} E{episode} · {episodeTitle}
              </div>
            )}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {sources.length > 1 && !isRetrying && !hasPermanentError && (
              <select
                className="pp-select"
                value={activeSourceIndex}
                onChange={(e) => {
                  setActiveSourceIndex(Number(e.target.value));
                  setIsRetrying(false);
                  setHasPermanentError(false);
                }}
              >
                {sources.map((s, idx) => (
                  <option key={s.id} value={idx}>
                    {s.provider}
                  </option>
                ))}
              </select>
            )}
            <button type="button" className="pp-icon-btn" onClick={onClose} aria-label={copy.actions.close}>
              <CloseIcon />
            </button>
          </div>
        </div>

        <div style={{ position: 'relative', aspectRatio: '16 / 9', background: '#000' }}>
          {loading ? (
            <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-secondary)' }}>
              Cargando servidor…
            </div>
          ) : hasPermanentError ? (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                textAlign: 'center',
                padding: 24,
                gap: 12,
              }}
            >
              <div style={{ fontSize: 17, fontWeight: 700, color: 'var(--text-primary)' }}>
                Content Temporarily Unavailable, please check in a minute
              </div>
              <button
                type="button"
                className="pp-btn-secondary pp-btn-sm"
                onClick={() => {
                  setRetryCount(0);
                  setHasPermanentError(false);
                  setActiveSourceIndex(0);
                }}
              >
                Reintentar ahora
              </button>
            </div>
          ) : isRetrying ? (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                textAlign: 'center',
                padding: 24,
                gap: 10,
              }}
            >
              <div style={{ fontSize: 16, fontWeight: 600, color: 'var(--text-silver)' }}>
                Content Temporarily Unavailable Retrying in {countdown} seconds
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                Intento {retryCount + 1} de {MAX_RETRIES}
              </div>
            </div>
          ) : activeSource ? (
            activeSource.kind === 'embed' ? (
              <iframe
                key={activeSource.url}
                src={activeSource.url}
                title={media.title}
                style={{ width: '100%', height: '100%', border: 0 }}
                allow="autoplay *; fullscreen *; encrypted-media *; picture-in-picture *"
                referrerPolicy="no-referrer"
                allowFullScreen
                onError={handleSourceFailure}
              />
            ) : (
              <>
                <video
                  ref={videoRef}
                  playsInline
                  onClick={togglePlay}
                  onPlay={() => setPlaying(true)}
                  onPause={() => setPlaying(false)}
                  onTimeUpdate={handleTimeUpdate}
                  onEnded={() => persistProgress(duration, duration, true)}
                  style={{ width: '100%', height: '100%', background: '#000', cursor: 'pointer' }}
                >
                  {activeSource.subtitles.map((sub) => (
                    <track key={sub.lang} kind="subtitles" srcLang={sub.lang} label={sub.label} src={sub.url} />
                  ))}
                </video>

                {/* Minimalist overlay controls for direct HLS/MP4 */}
                <div
                  style={{
                    position: 'absolute',
                    left: 0,
                    right: 0,
                    bottom: 0,
                    padding: '28px 18px 14px',
                    background: 'linear-gradient(180deg, rgba(0,0,0,0) 0%, rgba(0,0,0,0.88) 100%)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                  }}
                >
                  <input
                    type="range"
                    min={0}
                    max={duration || 100}
                    value={currentTime}
                    onChange={(e) => {
                      const t = Number(e.target.value);
                      if (videoRef.current) videoRef.current.currentTime = t;
                      setCurrentTime(t);
                    }}
                    aria-label="Seek"
                    style={{ width: '100%', accentColor: '#ffffff', cursor: 'pointer' }}
                  />
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12.5 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <button type="button" className="pp-icon-btn" onClick={togglePlay} aria-label="Play or pause">
                        {playing ? <PauseIcon /> : <PlayIcon />}
                      </button>
                      <button type="button" className="pp-icon-btn" onClick={toggleMute} aria-label="Mute">
                        <VolumeIcon muted={muted} />
                      </button>
                      <span style={{ color: 'var(--text-silver)', fontVariantNumeric: 'tabular-nums' }}>
                        {formatDurationSeconds(currentTime)} / {formatDurationSeconds(duration)}
                      </span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      <span className="pp-badge">{activeSource.label}</span>
                      <button type="button" className="pp-icon-btn" onClick={toggleFullscreen} aria-label="Fullscreen">
                        <FullscreenIcon />
                      </button>
                    </div>
                  </div>
                </div>
              </>
            )
          ) : (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--text-secondary)',
              }}
            >
              Content Temporarily Unavailable, please check in a minute
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
