import type { MediaDetail, PlaybackResponse, PlaybackSource } from '@shared/types';
import Hls from 'hls.js';
import { useEffect, useRef, useState } from 'react';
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
  mode?: 'stream' | 'trailer';
  onClose: () => void;
}

export function VideoPlayerModal({
  media,
  playback,
  loading,
  season = 0,
  episode = 0,
  episodeTitle = null,
  stillPath = null,
  startAtSeconds = 0,
  mode = 'stream',
  onClose,
}: VideoPlayerModalProps) {
  const { copy } = useAuth();
  const { saveProgress } = useLibrary();

  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  const sources = playback?.sources ?? [];
  const [selectedSourceId, setSelectedSourceId] = useState<string | null>(null);
  const activeSource: PlaybackSource | null =
    sources.find((s) => s.id === selectedSourceId) ?? sources[0] ?? null;

  const trailer = playback?.trailer ?? media.videos[0] ?? null;
  const showTrailer = mode === 'trailer' || (!loading && !activeSource && Boolean(trailer));

  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(startAtSeconds);
  const [duration, setDuration] = useState(0);
  const [streamError, setStreamError] = useState<string | null>(null);
  const lastSavedRef = useRef(0);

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
      if (!videoRef.current || showTrailer) return;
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
  }, [onClose, showTrailer]);

  useEffect(() => {
    if (showTrailer || !activeSource || !videoRef.current) return;
    const video = videoRef.current;
    setStreamError(null);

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
      } else if (Hls.isSupported()) {
        hls = new Hls({ enableWorker: true });
        hls.loadSource(activeSource.url);
        hls.attachMedia(video);
        hls.on(Hls.Events.MANIFEST_PARSED, seekIfNeeded);
        hls.on(Hls.Events.ERROR, (_e, data) => {
          if (data.fatal) setStreamError('Stream playback error.');
        });
      } else {
        setStreamError('HLS is not supported in this browser.');
      }
    } else {
      video.src = activeSource.url;
      video.addEventListener('loadedmetadata', seekIfNeeded, { once: true });
    }

    return () => {
      if (video.duration > 0 && video.currentTime > 5) {
        persistProgress(video.currentTime, video.duration);
      }
      if (hls) hls.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSource?.id, showTrailer]);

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
            {sources.length > 1 && !showTrailer && (
              <select
                className="pp-select"
                value={activeSource?.id ?? ''}
                onChange={(e) => setSelectedSourceId(e.target.value)}
              >
                {sources.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.provider} · {s.label}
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
              Loading…
            </div>
          ) : showTrailer && trailer ? (
            <>
              <iframe
                title={trailer.name}
                src={
                  trailer.site === 'YouTube'
                    ? `https://www.youtube-nocookie.com/embed/${trailer.key}?autoplay=1&rel=0`
                    : `https://player.vimeo.com/video/${trailer.key}?autoplay=1`
                }
                style={{ width: '100%', height: '100%', border: 0 }}
                allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
                allowFullScreen
              />
              {mode === 'stream' && !activeSource && (
                <div
                  style={{
                    position: 'absolute',
                    left: 16,
                    bottom: 16,
                    padding: '8px 14px',
                    borderRadius: 10,
                    background: 'rgba(10,10,13,0.86)',
                    border: '1px solid var(--border-medium)',
                    fontSize: 12,
                    color: 'var(--text-silver)',
                  }}
                >
                  {copy.media.noStreamTitle} — {trailer.type}
                </div>
              )}
            </>
          ) : activeSource ? (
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

              {streamError && (
                <div
                  style={{
                    position: 'absolute',
                    inset: 0,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    background: 'rgba(0,0,0,0.8)',
                    color: 'var(--accent-danger)',
                  }}
                >
                  {streamError}
                </div>
              )}

              {/* Custom minimalist player controls */}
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
                    <span className="pp-badge">{activeSource.license}</span>
                    <button type="button" className="pp-icon-btn" onClick={toggleFullscreen} aria-label="Fullscreen">
                      <FullscreenIcon />
                    </button>
                  </div>
                </div>
              </div>
            </>
          ) : (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                padding: 32,
                textAlign: 'center',
                gap: 10,
              }}
            >
              <div style={{ fontSize: 18, fontWeight: 700 }}>{copy.media.noStreamTitle}</div>
              <p style={{ maxWidth: 460, margin: 0, fontSize: 14, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                {copy.media.noStreamBody}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
