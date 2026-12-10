import type { AudioLanguageCode, MediaDetail, PlaybackResponse, PlaybackSource, UserPlaybackPreferences } from '@shared/types';
import Hls from 'hls.js';
import { motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getStoredPlaybackPrefs } from '@/lib/api';
import { formatDurationSeconds, formatRuntime } from '@/lib/media';
import {
  type AudioTrack,
  buildEmbedUrl,
  type CaptionTrack,
  createEmbedAdapter,
  NativeVideoAdapter,
  type PlayerAdapter,
} from '@/lib/playerAdapters';
import { useAuth } from '@/state/AuthContext';
import { useLibrary } from '@/state/useLibrary';
import {
  ArrowLeftIcon,
  CheckIcon,
  CloseIcon,
  FullscreenIcon,
  HeartIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  SettingsIcon,
  StarIcon,
  VolumeIcon,
} from './Icons';

interface VideoPlayerModalProps {
  media: MediaDetail;
  playback: PlaybackResponse | undefined;
  loading: boolean;
  season?: number;
  episode?: number;
  episodeTitle?: string | null;
  stillPath?: string | null;
  startAtSeconds?: number;
  startFullscreen?: boolean;
  onNextEpisode?: () => void;
  onClose: () => void;
}

const MAX_RETRIES = 6;
const RETRY_SECONDS = 10;
const HUD_AUTO_HIDE_MS = 4000;

export function VideoPlayerModal({
  media,
  playback,
  loading,
  season = 0,
  episode = 0,
  episodeTitle = null,
  stillPath = null,
  startAtSeconds = 0,
  startFullscreen = false,
  onNextEpisode,
  onClose,
}: VideoPlayerModalProps) {
  const { copy, lang } = useAuth();
  const { saveProgress, isInList, toggleList } = useLibrary();

  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const adapterRef = useRef<PlayerAdapter | null>(null);
  const hudTimerRef = useRef<number | null>(null);
  const lastSavedRef = useRef(0);
  const recordedEmbedRef = useRef(false);

  const sources = useMemo(() => playback?.sources ?? [], [playback?.sources]);
  const [userSourceIndex, setUserSourceIndex] = useState<number | null>(null);
  const activeSourceIndex = userSourceIndex ?? 0;
  const activeSource: PlaybackSource | null = sources[activeSourceIndex] ?? sources[0] ?? null;

  const [isFullscreen, setIsFullscreen] = useState(startFullscreen);
  const [hudVisible, setHudVisible] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [prefs, setPrefs] = useState<UserPlaybackPreferences>(() => getStoredPlaybackPrefs());
  const [failoverNotice, setFailoverNotice] = useState<string | null>(null);

  // Unified playback state driven by the active PlayerAdapter
  const [playing, setPlaying] = useState(true);
  const [muted, setMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(startAtSeconds);
  const [resumeAtSeconds, setResumeAtSeconds] = useState(startAtSeconds);
  const [duration, setDuration] = useState(0);
  const [captionTracks, setCaptionTracks] = useState<CaptionTrack[]>([]);
  const [audioTracks, setAudioTracks] = useState<AudioTrack[]>([]);

  // Retry logic state
  const [retryCount, setRetryCount] = useState(0);
  const [countdown, setCountdown] = useState(RETRY_SECONDS);
  const [isRetrying, setIsRetrying] = useState(false);
  const [hasPermanentError, setHasPermanentError] = useState(false);

  const updatePrefs = (patch: Partial<UserPlaybackPreferences>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem('playplus.playback_prefs', JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const focusControlBar = useCallback(() => {
    window.requestAnimationFrame(() => {
      const btn =
        containerRef.current?.querySelector<HTMLElement>('[data-tv-key="player-play-btn"]') ??
        containerRef.current?.querySelector<HTMLElement>('.pp-video-controls [data-tv-focus="true"]') ??
        containerRef.current?.querySelector<HTMLElement>('[data-tv-autofocus="true"], [data-tv-focus="true"]');
      btn?.focus({ preventScroll: true });
    });
  }, []);

  const scheduleHudAutoHide = useCallback(() => {
    if (hudTimerRef.current) window.clearTimeout(hudTimerRef.current);
    if (isFullscreen && !settingsOpen) {
      hudTimerRef.current = window.setTimeout(() => setHudVisible(false), HUD_AUTO_HIDE_MS);
    }
  }, [isFullscreen, settingsOpen]);

  const bumpHud = useCallback(
    (focusBar = false) => {
      setHudVisible(true);
      scheduleHudAutoHide();
      if (focusBar) focusControlBar();
    },
    [focusControlBar, scheduleHudAutoHide],
  );

  // Keep control bar auto-hiding after 4s of inactivity while fullscreen
  useEffect(() => {
    if (!isFullscreen || settingsOpen) {
      setHudVisible(true);
      if (hudTimerRef.current) window.clearTimeout(hudTimerRef.current);
      return;
    }
    if (hudVisible) scheduleHudAutoHide();
    const wakePointer = () => bumpHud(false);
    window.addEventListener('mousemove', wakePointer);
    return () => {
      if (hudTimerRef.current) window.clearTimeout(hudTimerRef.current);
      window.removeEventListener('mousemove', wakePointer);
    };
  }, [bumpHud, hudVisible, isFullscreen, scheduleHudAutoHide, settingsOpen]);

  // Focus our own control bar on mount (never inside the iframe)
  useEffect(() => {
    focusControlBar();
  }, [focusControlBar, activeSource?.id]);

  const persistProgress = useCallback(
    (pos: number, dur: number, completed = false) => {
      if (dur <= 0) return;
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
    },
    [episode, episodeTitle, media.backdropPath, media.id, media.posterPath, media.title, media.type, saveProgress, season, stillPath],
  );

  const flushAdapterProgress = useCallback(() => {
    const adapter = adapterRef.current;
    if (!adapter) return;
    const pos = adapter.getCurrentTime();
    const dur = adapter.getDuration();
    if (dur > 0 && pos > 5) {
      persistProgress(pos, dur);
    }
  }, [persistProgress]);

  const handleClose = useCallback(() => {
    flushAdapterProgress();
    onClose();
  }, [flushAdapterProgress, onClose]);

  const handleSourceFailure = useCallback(() => {
    if (activeSourceIndex + 1 < sources.length) {
      const nextSrc = sources[activeSourceIndex + 1];
      setUserSourceIndex(activeSourceIndex + 1);
      if (nextSrc) {
        setFailoverNotice(
          lang === 'es'
            ? `Cambiando automáticamente a ${nextSrc.provider}`
            : `Automatically switched to ${nextSrc.provider}`,
        );
      }
      return;
    }
    if (retryCount >= MAX_RETRIES) {
      setHasPermanentError(true);
      setIsRetrying(false);
    } else {
      setIsRetrying(true);
      setCountdown(RETRY_SECONDS);
    }
  }, [activeSourceIndex, lang, retryCount, sources]);

  // Wire up per-provider Embed Adapter
  useEffect(() => {
    if (!activeSource || activeSource.kind !== 'embed' || isRetrying || hasPermanentError) return;

    if (!recordedEmbedRef.current) {
      recordedEmbedRef.current = true;
      const estimatedDuration = (media.runtime && media.runtime > 0 ? media.runtime : 90) * 60;
      const initialPos = startAtSeconds > 35 ? startAtSeconds : 45;
      persistProgress(initialPos, estimatedDuration, false);
    }

    const adapter = createEmbedAdapter(
      activeSource,
      () => iframeRef.current,
      {
        onReady: () => {
          setCaptionTracks(adapter.getCaptionTracks());
          setAudioTracks(adapter.getAudioTracks());
        },
        onStateChange: (state) => {
          if (state === 'playing') setPlaying(true);
          else if (state === 'paused') {
            setPlaying(false);
            const pos = adapter.getCurrentTime();
            const dur = adapter.getDuration();
            if (dur > 0 && pos > 5) persistProgress(pos, dur);
          } else if (state === 'ended') {
            setPlaying(false);
            const dur = adapter.getDuration();
            if (dur > 0) persistProgress(dur, dur, true);
          }
        },
        onTimeUpdate: (ct, dur) => {
          setCurrentTime(ct);
          if (dur > 0) setDuration(dur);
          if (dur > 0 && ct - lastSavedRef.current >= 5) {
            lastSavedRef.current = ct;
            persistProgress(ct, dur);
          }
        },
        onError: () => {
          handleSourceFailure();
        },
        onTracksChange: () => {
          setCaptionTracks(adapter.getCaptionTracks());
          setAudioTracks(adapter.getAudioTracks());
        },
      },
      resumeAtSeconds,
    );

    adapterRef.current = adapter;
    setCaptionTracks(adapter.getCaptionTracks());
    setAudioTracks(adapter.getAudioTracks());

    return () => {
      const pos = adapter.getCurrentTime();
      const dur = adapter.getDuration();
      if (dur > 0 && pos > 5) persistProgress(pos, dur);
      adapter.destroy();
      if (adapterRef.current === adapter) adapterRef.current = null;
    };
  }, [activeSource, handleSourceFailure, hasPermanentError, isRetrying, media.runtime, persistProgress, resumeAtSeconds, startAtSeconds]);

  // Wire up Native HLS / <video> Adapter
  useEffect(() => {
    if (!activeSource || activeSource.kind === 'embed' || !videoRef.current) return;
    const video = videoRef.current;
    let hls: Hls | null = null;
    let settled = false;

    const disableSubtitles = () => {
      for (let i = 0; i < video.textTracks.length; i++) {
        video.textTracks[i].mode = 'disabled';
      }
    };

    const markReady = () => {
      settled = true;
    };

    const seekIfNeeded = () => {
      settled = true;
      disableSubtitles();
      if (resumeAtSeconds > 5 && Number.isFinite(video.duration) && resumeAtSeconds < video.duration - 10) {
        video.currentTime = resumeAtSeconds;
      }
      video.play().catch(() => undefined);
    };

    const watchdog = window.setTimeout(() => {
      if (!settled && video.readyState < 2) {
        handleSourceFailure();
      }
    }, 12000);

    video.addEventListener('playing', markReady, { once: true });

    if (activeSource.kind === 'hls') {
      if (Hls.isSupported()) {
        hls = new Hls({
          enableWorker: true,
          manifestLoadingTimeOut: 7000,
          manifestLoadingMaxRetry: 1,
          levelLoadingTimeOut: 7000,
          fragLoadingTimeOut: 10000,
        });
        hls.subtitleDisplay = false;
        hls.loadSource(activeSource.url);
        hls.attachMedia(video);
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (hls) hls.subtitleTrack = -1;
          seekIfNeeded();
        });
        hls.on(Hls.Events.ERROR, (_e, data) => {
          if (data.fatal) {
            settled = true;
            handleSourceFailure();
          }
        });
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = activeSource.url;
        video.addEventListener('loadedmetadata', seekIfNeeded, { once: true });
        video.addEventListener('error', handleSourceFailure, { once: true });
      } else {
        handleSourceFailure();
      }
    } else {
      video.src = activeSource.url;
      video.addEventListener('loadedmetadata', seekIfNeeded, { once: true });
      video.addEventListener('error', handleSourceFailure, { once: true });
    }

    const adapter = new NativeVideoAdapter(activeSource.providerId ?? 'hls', video, hls, {
      onReady: () => {
        setCaptionTracks(adapter.getCaptionTracks());
        setAudioTracks(adapter.getAudioTracks());
      },
      onStateChange: (state) => {
        if (state === 'playing') setPlaying(true);
        else if (state === 'paused') {
          setPlaying(false);
          const pos = adapter.getCurrentTime();
          const dur = adapter.getDuration();
          if (dur > 0 && pos > 5) persistProgress(pos, dur);
        } else if (state === 'ended') {
          setPlaying(false);
          const dur = adapter.getDuration();
          if (dur > 0) persistProgress(dur, dur, true);
        }
      },
      onTimeUpdate: (ct, dur) => {
        setCurrentTime(ct);
        if (dur > 0) setDuration(dur);
        if (dur > 0 && ct - lastSavedRef.current >= 5) {
          lastSavedRef.current = ct;
          persistProgress(ct, dur);
        }
      },
      onTracksChange: () => {
        setCaptionTracks(adapter.getCaptionTracks());
        setAudioTracks(adapter.getAudioTracks());
      },
    });

    adapterRef.current = adapter;
    setCaptionTracks(adapter.getCaptionTracks());
    setAudioTracks(adapter.getAudioTracks());

    return () => {
      window.clearTimeout(watchdog);
      video.removeEventListener('playing', markReady);
      const pos = adapter.getCurrentTime();
      const dur = adapter.getDuration();
      if (dur > 0 && pos > 5) persistProgress(pos, dur);
      adapter.destroy();
      if (adapterRef.current === adapter) adapterRef.current = null;
      if (hls) hls.destroy();
    };
  }, [activeSource, handleSourceFailure, persistProgress, resumeAtSeconds]);

  useEffect(() => {
    if (!isRetrying) return;
    if (countdown > 0) {
      const timer = setTimeout(() => setCountdown((c) => c - 1), 1000);
      return () => clearTimeout(timer);
    }
    setIsRetrying(false);
    setRetryCount((r) => r + 1);
    setUserSourceIndex(null);
  }, [isRetrying, countdown]);

  const toggleFullscreen = useCallback(() => {
    setIsFullscreen((prev) => {
      const next = !prev;
      if (next && containerRef.current?.requestFullscreen) {
        containerRef.current.requestFullscreen().catch(() => undefined);
      } else if (!next && document.fullscreenElement) {
        document.exitFullscreen().catch(() => undefined);
      }
      return next;
    });
  }, []);

  useEffect(() => {
    const onFsChange = () => {
      if (!document.fullscreenElement) setIsFullscreen(false);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const closeSettingsAndRefocus = useCallback(() => {
    setSettingsOpen(false);
    focusControlBar();
  }, [focusControlBar]);

  // Unified remote & keyboard handler connected directly to PlayerAdapter
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const kc = e.keyCode;
      const adapter = adapterRef.current;

      if (e.key === 'ContextMenu' || kc === 82 || kc === 93) {
        e.preventDefault();
        e.stopImmediatePropagation();
        setHudVisible(true);
        setSettingsOpen((o) => !o);
        return;
      }

      if (e.key === 'Escape' || e.key === 'GoBack' || e.key === 'BrowserBack' || kc === 4 || kc === 10009) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (settingsOpen) {
          closeSettingsAndRefocus();
          return;
        }
        if (isFullscreen && !startFullscreen) setIsFullscreen(false);
        else handleClose();
        return;
      }

      // Hardware media keys always control the adapter directly
      if (e.key === 'MediaPlayPause' || e.key === 'PlayPause' || kc === 85 || kc === 179) {
        e.preventDefault();
        e.stopImmediatePropagation();
        adapter?.togglePlay();
        bumpHud(false);
        return;
      }
      if (e.key === 'MediaPlay' || kc === 126) {
        e.preventDefault();
        e.stopImmediatePropagation();
        adapter?.play();
        bumpHud(false);
        return;
      }
      if (e.key === 'MediaPause' || kc === 127) {
        e.preventDefault();
        e.stopImmediatePropagation();
        adapter?.pause();
        bumpHud(false);
        return;
      }
      if (e.key === 'MediaFastForward' || kc === 90) {
        e.preventDefault();
        e.stopImmediatePropagation();
        adapter?.seek(10);
        bumpHud(false);
        return;
      }
      if (e.key === 'MediaRewind' || kc === 89) {
        e.preventDefault();
        e.stopImmediatePropagation();
        adapter?.seek(-10);
        bumpHud(false);
        return;
      }

      if (e.key === 'f' || e.key === 'F') {
        toggleFullscreen();
        return;
      }
      if ((e.key === 'm' || e.key === 'M') && videoRef.current) {
        videoRef.current.muted = !videoRef.current.muted;
        setMuted(videoRef.current.muted);
        return;
      }

      if (!settingsOpen && isFullscreen) {
        if (!hudVisible) {
          // Control bar hidden: Enter = play/pause, Left/Right = -10/+10s, Up/Down = show bar
          if (e.key === 'Enter' || e.key === 'Select' || e.key === ' ' || kc === 13 || kc === 23 || kc === 66) {
            e.preventDefault();
            e.stopImmediatePropagation();
            adapter?.togglePlay();
            return;
          }
          if (e.key === 'ArrowLeft' || kc === 21) {
            e.preventDefault();
            e.stopImmediatePropagation();
            adapter?.seek(-10);
            return;
          }
          if (e.key === 'ArrowRight' || kc === 22) {
            e.preventDefault();
            e.stopImmediatePropagation();
            adapter?.seek(10);
            return;
          }
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || kc === 19 || kc === 20) {
            e.preventDefault();
            e.stopImmediatePropagation();
            bumpHud(true);
            return;
          }
        } else if (
          e.key === 'ArrowLeft' ||
          e.key === 'ArrowRight' ||
          e.key === 'ArrowUp' ||
          e.key === 'ArrowDown' ||
          e.key === 'Enter' ||
          e.key === 'Select' ||
          (kc >= 19 && kc <= 23) ||
          kc === 13 ||
          kc === 66
        ) {
          // Bar is visible: let useDpadNavigation navigate our control bar and reset 4s inactivity timer
          scheduleHudAutoHide();
        }
      }
    };

    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [bumpHud, closeSettingsAndRefocus, handleClose, hudVisible, isFullscreen, scheduleHudAutoHide, settingsOpen, startFullscreen, toggleFullscreen]);

  const availableAudioLanguages = useMemo(() => {
    const audioOrder: AudioLanguageCode[] = ['es-419', 'es-ES', 'en'];
    return audioOrder.filter((code) => sources.some((s) => s.audioLanguage === code));
  }, [sources]);

  const canSwitchLanguage = audioTracks.length > 1 || availableAudioLanguages.length > 1;
  const activeCaption = captionTracks.find((t) => t.active) ?? null;

  const handleCycleCaptions = () => {
    const adapter = adapterRef.current;
    if (!adapter || captionTracks.length === 0) return;
    if (!activeCaption) {
      adapter.setCaptionTrack(captionTracks[0].id);
    } else {
      const idx = captionTracks.findIndex((t) => t.id === activeCaption.id);
      const next = captionTracks[idx + 1] ?? null;
      adapter.setCaptionTrack(next ? next.id : null);
    }
    bumpHud(false);
  };

  const handleSwitchLanguage = () => {
    const adapter = adapterRef.current;
    if (adapter && audioTracks.length > 1) {
      const curIdx = audioTracks.findIndex((t) => t.active);
      const next = audioTracks[(curIdx + 1) % audioTracks.length];
      if (next) adapter.setAudioTrack(next.id);
      bumpHud(false);
      return;
    }
    if (availableAudioLanguages.length <= 1) return;
    const curIdx = availableAudioLanguages.indexOf(activeSource?.audioLanguage ?? 'es-419');
    const nextLang = availableAudioLanguages[(curIdx + 1) % availableAudioLanguages.length];
    const matchIdx = sources.findIndex((s) => s.audioLanguage === nextLang);
    if (matchIdx >= 0) {
      const pos = adapter?.getCurrentTime() ?? currentTime;
      const dur = adapter?.getDuration() ?? duration;
      const targetResume = pos > 5 ? Math.max(0, Math.floor(pos - 5)) : resumeAtSeconds;
      setResumeAtSeconds(targetResume);
      setCurrentTime(targetResume);
      if (dur > 0) persistProgress(targetResume, dur);
      setUserSourceIndex(matchIdx);
      updatePrefs({ preferredAudio: nextLang, lastProvider: sources[matchIdx].providerId });
    }
    bumpHud(false);
  };

  const toggleMute = () => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = !v.muted;
    setMuted(v.muted);
    bumpHud(false);
  };

  const inWatchlist = isInList(media.type, media.id, 'watchlist');
  const isFavorite = isInList(media.type, media.id, 'favorite');
  const embedUrl = activeSource?.kind === 'embed' ? buildEmbedUrl(activeSource, resumeAtSeconds) : '';

  return (
    <motion.div
      ref={containerRef}
      className={`pp-modal-backdrop ${isFullscreen ? 'is-fullscreen' : ''} ${isFullscreen && !hudVisible ? 'is-hud-hidden' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={media.title}
      data-tv-scope="true"
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 16 }}
      transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
    >
      {/* Top Bar (Title + Close) */}
      <header className="pp-player-header">
        <button
          type="button"
          data-tv-focus="true"
          className="pp-icon-btn"
          onClick={handleClose}
          aria-label={copy.actions.close}
        >
          <ArrowLeftIcon />
        </button>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontSize: 15, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {media.title}
          </div>
          {episodeTitle && (
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              S{season} E{episode} · {episodeTitle}
            </div>
          )}
        </div>
        {onNextEpisode && (
          <button
            type="button"
            data-tv-focus="true"
            className="pp-btn-secondary pp-btn-sm"
            style={{ height: 32, fontSize: 12 }}
            onClick={onNextEpisode}
          >
            <span>{lang === 'es' ? 'Siguiente ep.' : 'Next ep.'}</span>
          </button>
        )}
        <button
          type="button"
          data-tv-focus="true"
          data-tv-key="player-settings-btn"
          className="pp-icon-btn"
          onClick={() => setSettingsOpen((o) => !o)}
          aria-label={lang === 'es' ? 'Audio y configuración' : 'Audio & Settings'}
          title={lang === 'es' ? 'Audio y subtítulos' : 'Audio & subtitles'}
        >
          <SettingsIcon />
        </button>
        {!startFullscreen && (
          <button
            type="button"
            data-tv-focus="true"
            className="pp-icon-btn"
            onClick={toggleFullscreen}
            aria-label="Fullscreen"
            title={lang === 'es' ? 'Pantalla completa' : 'Fullscreen'}
          >
            <FullscreenIcon />
          </button>
        )}
        <button
          type="button"
          data-tv-focus="true"
          className="pp-icon-btn"
          onClick={handleClose}
          aria-label={copy.actions.close}
        >
          <CloseIcon />
        </button>
      </header>

      {/* 16:9 Video Stage with Unified Play+ Control Bar */}
      <div className="pp-player-stage">
        {loading ? (
          <div style={{ color: 'var(--text-secondary)', fontSize: 14 }}>Conectando servidor…</div>
        ) : hasPermanentError ? (
          <div style={{ textAlign: 'center', padding: 28, display: 'flex', flexDirection: 'column', gap: 14, alignItems: 'center' }}>
            <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--text-primary)' }}>
              Contenido no disponible
            </div>
            <button
              type="button"
              data-tv-focus="true"
              data-tv-autofocus="true"
              className="pp-btn-primary"
              onClick={() => {
                setRetryCount(0);
                setHasPermanentError(false);
                setUserSourceIndex(null);
              }}
            >
              Reintentar ahora
            </button>
          </div>
        ) : isRetrying ? (
          <div style={{ textAlign: 'center', padding: 28, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontSize: 15.5, fontWeight: 600, color: 'var(--text-silver)' }}>
              Contenido temporalmente no disponible. Reintentando en {countdown} s
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
              Intento {retryCount + 1} de {MAX_RETRIES}
            </div>
          </div>
        ) : activeSource ? (
          <div style={{ position: 'relative', width: '100%', height: '100%', display: 'flex', alignItems: 'center' }}>
            {activeSource.kind === 'embed' ? (
              <iframe
                ref={iframeRef}
                key={`${activeSource.url}-${resumeAtSeconds}`}
                tabIndex={-1}
                referrerPolicy="no-referrer"
                src={embedUrl}
                title={media.title}
                style={{ width: '100%', height: '100%', border: 0, background: '#000' }}
                allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
                allowFullScreen
                onLoad={() => {
                  // Keep focus on our own React control bar — never inside the iframe
                  focusControlBar();
                  scheduleHudAutoHide();
                }}
                onError={handleSourceFailure}
              />
            ) : (
              <video
                ref={videoRef}
                playsInline
                onClick={() => adapterRef.current?.togglePlay()}
                style={{ width: '100%', height: '100%', maxHeight: '100%', background: '#000', cursor: 'pointer' }}
              >
                {activeSource.subtitles.map((sub) => (
                  <track key={sub.lang} kind="subtitles" srcLang={sub.lang} label={sub.label} src={sub.url} />
                ))}
              </video>
            )}

            {/* Unified Own React Control Bar (D-pad navigable, auto-hides after 4s) */}
            <div
              className="pp-video-controls"
              style={{
                position: 'absolute',
                left: 0,
                right: 0,
                bottom: 0,
                zIndex: 9,
                padding: '28px 24px 20px',
                background: 'linear-gradient(180deg, rgba(0,0,0,0) 0%, rgba(0,0,0,0.92) 100%)',
                display: 'flex',
                flexDirection: 'column',
                gap: 12,
              }}
            >
              <input
                type="range"
                data-tv-focus="true"
                min={0}
                max={duration > 0 ? duration : 100}
                value={duration > 0 ? Math.min(duration, currentTime) : 0}
                onChange={(e) => {
                  const t = Number(e.target.value);
                  adapterRef.current?.seekTo(t);
                  bumpHud(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowLeft' || e.keyCode === 21) {
                    e.preventDefault();
                    e.stopPropagation();
                    adapterRef.current?.seek(-10);
                    bumpHud(false);
                  } else if (e.key === 'ArrowRight' || e.keyCode === 22) {
                    e.preventDefault();
                    e.stopPropagation();
                    adapterRef.current?.seek(10);
                    bumpHud(false);
                  }
                }}
                aria-label="Seek"
                style={{ width: '100%', accentColor: '#ffffff', cursor: 'pointer' }}
              />
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 13, gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <button
                    type="button"
                    data-tv-focus="true"
                    className="pp-icon-btn"
                    onClick={() => {
                      adapterRef.current?.seek(-10);
                      bumpHud(false);
                    }}
                    aria-label="Rewind 10 seconds"
                    title="-10s"
                    style={{ width: 'auto', padding: '0 12px', fontSize: 12.5, fontWeight: 700 }}
                  >
                    -10s
                  </button>
                  <button
                    type="button"
                    data-tv-focus="true"
                    data-tv-autofocus="true"
                    data-tv-key="player-play-btn"
                    className="pp-icon-btn"
                    onClick={() => {
                      adapterRef.current?.togglePlay();
                      bumpHud(false);
                    }}
                    aria-label={playing ? 'Pause' : 'Play'}
                  >
                    {playing ? <PauseIcon /> : <PlayIcon />}
                  </button>
                  <button
                    type="button"
                    data-tv-focus="true"
                    className="pp-icon-btn"
                    onClick={() => {
                      adapterRef.current?.seek(10);
                      bumpHud(false);
                    }}
                    aria-label="Forward 10 seconds"
                    title="+10s"
                    style={{ width: 'auto', padding: '0 12px', fontSize: 12.5, fontWeight: 700 }}
                  >
                    +10s
                  </button>
                  {activeSource.kind !== 'embed' && (
                    <button
                      type="button"
                      data-tv-focus="true"
                      className="pp-icon-btn"
                      onClick={toggleMute}
                      aria-label="Mute"
                    >
                      <VolumeIcon muted={muted} />
                    </button>
                  )}
                  <span style={{ color: 'var(--text-silver)', fontVariantNumeric: 'tabular-nums' }}>
                    {formatDurationSeconds(currentTime)}
                    {duration > 0 ? ` / ${formatDurationSeconds(duration)}` : ''}
                  </span>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  {captionTracks.length > 0 && (
                    <button
                      type="button"
                      data-tv-focus="true"
                      className="pp-btn-secondary pp-btn-sm"
                      style={{ height: 34, fontSize: 12 }}
                      onClick={handleCycleCaptions}
                      aria-label={lang === 'es' ? 'Subtítulos' : 'Subtitles'}
                    >
                      <span>CC{activeCaption ? `: ${activeCaption.label}` : ''}</span>
                    </button>
                  )}
                  {canSwitchLanguage && (
                    <button
                      type="button"
                      data-tv-focus="true"
                      className="pp-btn-secondary pp-btn-sm"
                      style={{ height: 34, fontSize: 12 }}
                      onClick={handleSwitchLanguage}
                      aria-label={lang === 'es' ? 'Cambiar idioma' : 'Switch audio language'}
                    >
                      <span>
                        {lang === 'es' ? 'Idioma' : 'Audio'}:{' '}
                        {audioTracks.length > 1
                          ? (audioTracks.find((t) => t.active)?.label ?? 'Auto')
                          : activeSource.audioLanguage === 'es-419' || activeSource.audioLanguage === 'es-ES'
                            ? 'Español'
                            : 'Inglés'}
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    data-tv-focus="true"
                    className="pp-icon-btn"
                    onClick={handleClose}
                    aria-label={copy.actions.close}
                    title={copy.actions.close}
                  >
                    <CloseIcon />
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div style={{ color: 'var(--text-secondary)' }}>Contenido no disponible</div>
        )}
      </div>

      {/* Netflix-style Details & Controls Sheet below the 16:9 player (hidden when fullscreen) */}
      <div className="pp-player-details">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <h2 style={{ margin: 0, fontSize: 22, fontWeight: 800, letterSpacing: '-0.02em' }}>{media.title}</h2>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, fontSize: 13, color: 'var(--text-silver)' }}>
            {media.rating && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontWeight: 600 }}>
                <StarIcon style={{ color: 'var(--accent-rating)' }} />
                {media.rating.toFixed(1)}
              </span>
            )}
            {media.year && <span>{media.year}</span>}
            {formatRuntime(media.runtime) && <span>{formatRuntime(media.runtime)}</span>}
            <span className="pp-badge">HD</span>
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          <button type="button" className="pp-btn-primary pp-btn-sm" onClick={toggleFullscreen}>
            <FullscreenIcon style={{ width: 15, height: 15 }} />
            <span>{lang === 'es' ? 'Pantalla completa' : 'Fullscreen'}</span>
          </button>

          <button
            type="button"
            className={`pp-btn-secondary pp-btn-sm ${inWatchlist ? 'is-active' : ''}`}
            onClick={() => toggleList.mutate({ media, list: 'watchlist' })}
          >
            {inWatchlist ? <CheckIcon /> : <PlusIcon />}
            <span>{inWatchlist ? copy.actions.inList : copy.actions.addToList}</span>
          </button>

          <button
            type="button"
            className={`pp-btn-secondary pp-btn-sm ${isFavorite ? 'is-active' : ''}`}
            onClick={() => toggleList.mutate({ media, list: 'favorite' })}
          >
            <HeartIcon filled={isFavorite} />
            <span>{copy.actions.favorite}</span>
          </button>
        </div>

        {media.overview && (
          <p style={{ margin: 0, fontSize: 14, lineHeight: 1.55, color: 'var(--text-secondary)' }}>
            {media.overview}
          </p>
        )}
      </div>

      {/* Subtle Language Fallback / Failover Notice */}
      {(failoverNotice || playback?.languageFallbackNotice) && (
        <div
          style={{
            position: 'fixed',
            bottom: 92,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 75,
            padding: '10px 18px',
            borderRadius: 999,
            background: 'rgba(14, 15, 20, 0.92)',
            border: '1px solid rgba(255, 255, 255, 0.16)',
            color: '#e5e7eb',
            fontSize: 13,
            fontWeight: 500,
            pointerEvents: 'none',
          }}
        >
          {failoverNotice ?? playback?.languageFallbackNotice}
        </div>
      )}

      {/* Audio, Subtitles & Quality Settings Menu */}
      {settingsOpen && (
        <div
          data-tv-scope="true"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 95,
            background: 'rgba(0, 0, 0, 0.82)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 20,
          }}
          onClick={closeSettingsAndRefocus}
        >
          <div
            style={{
              width: '100%',
              maxWidth: 680,
              maxHeight: '86vh',
              overflowY: 'auto',
              background: '#0d0e12',
              border: '1px solid rgba(255, 255, 255, 0.14)',
              borderRadius: 18,
              padding: 24,
              display: 'flex',
              flexDirection: 'column',
              gap: 20,
              color: '#ffffff',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid rgba(255,255,255,0.1)', paddingBottom: 14 }}>
              <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>
                {lang === 'es' ? 'Audio, Subtítulos y Calidad' : 'Audio, Subtitles & Quality'}
              </h3>
              <button
                type="button"
                data-tv-focus="true"
                className="pp-icon-btn"
                onClick={closeSettingsAndRefocus}
                aria-label={copy.actions.close}
              >
                <CloseIcon />
              </button>
            </div>

            {/* AUDIO */}
            <section style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ fontSize: 11.5, fontWeight: 700, letterSpacing: '0.08em', color: '#9ca3af' }}>AUDIO</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {audioTracks.length > 1
                  ? audioTracks.map((track, idx) => (
                      <button
                        key={track.id}
                        type="button"
                        data-tv-focus="true"
                        data-tv-autofocus={track.active || idx === 0 ? 'true' : undefined}
                        className={`pp-server-pill ${track.active ? 'is-active' : ''}`}
                        onClick={() => {
                          adapterRef.current?.setAudioTrack(track.id);
                          closeSettingsAndRefocus();
                        }}
                      >
                        {track.active && '✓ '}
                        {track.label}
                      </button>
                    ))
                  : (
                      [
                        { code: 'es-419' as AudioLanguageCode, label: 'Español latino' },
                        { code: 'es-ES' as AudioLanguageCode, label: 'Español de España' },
                        { code: 'en' as AudioLanguageCode, label: 'English / Original' },
                        { code: 'subtitled' as AudioLanguageCode, label: 'Subtitulado' },
                      ]
                    )
                      .filter((opt) => sources.some((s) => s.audioLanguage === opt.code))
                      .map((opt, idx) => {
                        const isSelected = activeSource?.audioLanguage === opt.code;
                        return (
                          <button
                            key={opt.code}
                            type="button"
                            data-tv-focus="true"
                            data-tv-autofocus={isSelected || idx === 0 ? 'true' : undefined}
                            className={`pp-server-pill ${isSelected ? 'is-active' : ''}`}
                            onClick={() => {
                              const matchIdx = sources.findIndex((s) => s.audioLanguage === opt.code);
                              if (matchIdx >= 0) {
                                const pos = adapterRef.current?.getCurrentTime() ?? currentTime;
                                const dur = adapterRef.current?.getDuration() ?? duration;
                                const targetResume = pos > 5 ? Math.max(0, Math.floor(pos - 5)) : resumeAtSeconds;
                                setResumeAtSeconds(targetResume);
                                setCurrentTime(targetResume);
                                if (dur > 0) persistProgress(targetResume, dur);
                                setUserSourceIndex(matchIdx);
                                setFailoverNotice(null);
                              }
                              updatePrefs({ preferredAudio: opt.code });
                              closeSettingsAndRefocus();
                            }}
                          >
                            {isSelected && '✓ '}
                            {opt.label}
                          </button>
                        );
                      })}
              </div>
            </section>

            {/* SUBTITLES (shown only when the active adapter supports caption tracks) */}
            {captionTracks.length > 0 && (
              <section style={{ display: 'flex', flexDirection: 'column', gap: 10, borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: 14 }}>
                <div style={{ fontSize: 11.5, fontWeight: 700, letterSpacing: '0.08em', color: '#9ca3af' }}>
                  {lang === 'es' ? 'SUBTÍTULOS' : 'SUBTITLES'}
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  <button
                    type="button"
                    data-tv-focus="true"
                    className={`pp-server-pill ${!activeCaption ? 'is-active' : ''}`}
                    onClick={() => {
                      adapterRef.current?.setCaptionTrack(null);
                      updatePrefs({ preferredSubtitles: 'off' });
                      closeSettingsAndRefocus();
                    }}
                  >
                    {!activeCaption && '✓ '}Off
                  </button>
                  {captionTracks.map((sub) => (
                    <button
                      key={sub.id}
                      type="button"
                      data-tv-focus="true"
                      className={`pp-server-pill ${sub.active ? 'is-active' : ''}`}
                      onClick={() => {
                        adapterRef.current?.setCaptionTrack(sub.id);
                        if (sub.language) updatePrefs({ preferredSubtitles: sub.language });
                        closeSettingsAndRefocus();
                      }}
                    >
                      {sub.active && '✓ '}
                      {sub.label}
                    </button>
                  ))}
                </div>
              </section>
            )}

            {/* VIDEO QUALITY */}
            <section style={{ display: 'flex', flexDirection: 'column', gap: 10, borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: 14 }}>
              <div style={{ fontSize: 11.5, fontWeight: 700, letterSpacing: '0.08em', color: '#9ca3af' }}>
                {lang === 'es' ? 'CALIDAD DE VIDEO' : 'VIDEO QUALITY'}
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {(activeSource?.availableQualities?.length ? activeSource.availableQualities : ['auto']).map((q) => {
                  const isSelected = prefs.preferredQuality === q;
                  return (
                    <button
                      key={q}
                      type="button"
                      data-tv-focus="true"
                      className={`pp-server-pill ${isSelected ? 'is-active' : ''}`}
                      onClick={() => {
                        updatePrefs({ preferredQuality: q });
                        closeSettingsAndRefocus();
                      }}
                    >
                      {isSelected && '✓ '}
                      {q === 'auto' ? 'Auto' : q === '2160p' ? '2160p (4K)' : q}
                    </button>
                  );
                })}
              </div>
            </section>
          </div>
        </div>
      )}
    </motion.div>
  );
}
