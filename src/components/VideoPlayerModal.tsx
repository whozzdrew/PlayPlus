import type { AudioLanguageCode, MediaDetail, PlaybackResponse, PlaybackSource, UserPlaybackPreferences } from '@shared/types';
import Hls from 'hls.js';
import { motion } from 'motion/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getStoredPlaybackPrefs } from '@/lib/api';
import { formatDurationSeconds, formatRuntime } from '@/lib/media';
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
  const facilitoReadyRef = useRef(false);

  const sources = playback?.sources ?? [];
  const [userSourceIndex, setUserSourceIndex] = useState<number | null>(null);
  const activeSourceIndex = userSourceIndex ?? 0;
  const activeSource: PlaybackSource | null = sources[activeSourceIndex] ?? sources[0] ?? null;
  const [isFullscreen, setIsFullscreen] = useState(startFullscreen);
  const [hudVisible, setHudVisible] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [prefs, setPrefs] = useState<UserPlaybackPreferences>(() => getStoredPlaybackPrefs());
  const [failoverNotice, setFailoverNotice] = useState<string | null>(null);
  const hudTimerRef = useRef<number | null>(null);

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

  const scheduleHudAutoHide = useCallback(() => {
    if (hudTimerRef.current) window.clearTimeout(hudTimerRef.current);
    if (isFullscreen && startFullscreen && !settingsOpen) {
      hudTimerRef.current = window.setTimeout(() => setHudVisible(false), 5000);
    }
  }, [isFullscreen, settingsOpen, startFullscreen]);

  const bumpHud = useCallback(() => {
    setHudVisible(true);
    scheduleHudAutoHide();
  }, [scheduleHudAutoHide]);

  useEffect(() => {
    if (!isFullscreen || !startFullscreen || settingsOpen) {
      setHudVisible(true);
      if (hudTimerRef.current) window.clearTimeout(hudTimerRef.current);
      return;
    }
    if (hudVisible) scheduleHudAutoHide();
    const wakePointer = () => bumpHud();
    window.addEventListener('mousemove', wakePointer);
    window.addEventListener('pointerdown', wakePointer);
    return () => {
      if (hudTimerRef.current) window.clearTimeout(hudTimerRef.current);
      window.removeEventListener('mousemove', wakePointer);
      window.removeEventListener('pointerdown', wakePointer);
    };
  }, [bumpHud, hudVisible, isFullscreen, scheduleHudAutoHide, settingsOpen, startFullscreen]);

  // Direct video states
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(startAtSeconds);
  const [resumeAtSeconds, setResumeAtSeconds] = useState(startAtSeconds);
  const [duration, setDuration] = useState(0);

  // Retry logic state
  const [retryCount, setRetryCount] = useState(0);
  const [countdown, setCountdown] = useState(RETRY_SECONDS);
  const [isRetrying, setIsRetrying] = useState(false);
  const [hasPermanentError, setHasPermanentError] = useState(false);
  const lastSavedRef = useRef(0);
  const recordedEmbedRef = useRef(false);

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

  // Record embed playback into Continue Watching / History immediately and listen for postMessage progress
  useEffect(() => {
    if (!activeSource || activeSource.kind !== 'embed' || isRetrying || hasPermanentError) return;
    if (!recordedEmbedRef.current) {
      recordedEmbedRef.current = true;
      const estimatedDuration = (media.runtime && media.runtime > 0 ? media.runtime : 90) * 60;
      const initialPos = startAtSeconds > 35 ? startAtSeconds : 45;
      persistProgress(initialPos, estimatedDuration, false);
    }

    const onMessage = (event: MessageEvent) => {
      try {
        const data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
        if (data?.source === 'bingeapi_player') {
          if (data.event === 'duration' && typeof data.info === 'number' && data.info > 0) {
            setDuration(data.info);
          } else if (data.event === 'time' && typeof data.info === 'number') {
            setCurrentTime(data.info);
            if (data.info - lastSavedRef.current >= 5 && duration > 0) {
              lastSavedRef.current = data.info;
              persistProgress(data.info, duration);
            }
          } else if (data.event === 'play') {
            setPlaying(true);
          } else if (data.event === 'pause') {
            setPlaying(false);
          } else if (data.event === 'ended' && duration > 0) {
            persistProgress(duration, duration, true);
          } else if (data.event === 'error' && String(data.info || '').toLowerCase().includes('no sources')) {
            handleSourceFailure();
          }
          return;
        }
        if (event.origin === 'https://facilitoplay.com' && data?.source === 'facilitoplay') {
          if (data.event === 'unavailable' || data.event === 'error') {
            handleSourceFailure();
            return;
          }
          if (data.event === 'ready' || data.event === 'play' || data.event === 'time') {
            facilitoReadyRef.current = true;
          }
          const ct = typeof data.currentTime === 'number' ? data.currentTime : undefined;
          const dur = typeof data.duration === 'number' ? data.duration : undefined;
          if (typeof dur === 'number' && dur > 0) setDuration(dur);
          if (typeof ct === 'number') setCurrentTime(ct);
          if (data.event === 'play') {
            setPlaying(true);
          } else if (data.event === 'pause') {
            setPlaying(false);
            if (ct !== undefined && dur && dur > 0) persistProgress(ct, dur);
          } else if (data.event === 'time' && ct !== undefined && dur && dur > 0 && ct - lastSavedRef.current >= 5) {
            lastSavedRef.current = ct;
            persistProgress(ct, dur);
          } else if (data.event === 'ended' && dur && dur > 0) {
            persistProgress(dur, dur, true);
          }
          return;
        }
        if (event.origin === 'https://unlimplay.com' && data) {
          if (data.event === 'unavailable') {
            handleSourceFailure();
            return;
          }
          if (data.type === 'progress' && typeof data.t === 'number' && typeof data.d === 'number' && data.d > 0) {
            setDuration(data.d);
            setCurrentTime(data.t);
            if (data.ended) {
              persistProgress(data.d, data.d, true);
            } else if (data.t - lastSavedRef.current >= 5) {
              lastSavedRef.current = data.t;
              persistProgress(data.t, data.d);
            }
          }
          return;
        }
        if (data?.type === 'PLAYER_EVENT' && data?.data) {
          const { currentTime: ct, duration: dur } = data.data as { currentTime?: number; duration?: number };
          if (typeof ct === 'number' && typeof dur === 'number' && dur > 0 && ct > 30) {
            persistProgress(ct, dur);
          }
        }
      } catch {
        // ignore unrelated postMessages
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [activeSource, duration, handleSourceFailure, hasPermanentError, isRetrying, media.runtime, persistProgress, startAtSeconds]);

  useEffect(() => {
    facilitoReadyRef.current = false;
    if (activeSource?.providerId !== 'facilitoplay' || isRetrying || hasPermanentError) return;
    const timer = window.setTimeout(() => {
      if (!facilitoReadyRef.current) {
        handleSourceFailure();
      }
    }, 8000);
    return () => window.clearTimeout(timer);
  }, [activeSource?.id, activeSource?.providerId, handleSourceFailure, hasPermanentError, isRetrying]);

  useEffect(() => {
    if (activeSource?.providerId !== 'unlimplay' || isRetrying || hasPermanentError) return;
    let ticks = 0;
    const pulse = () => {
      try {
        iframeRef.current?.contentWindow?.postMessage({ type: 'ulp:go' }, '*');
      } catch {
        // ignore cross-origin postMessage errors
      }
    };
    pulse();
    const id = window.setInterval(() => {
      ticks += 1;
      pulse();
      if (ticks >= 20) window.clearInterval(id);
    }, 700);
    return () => window.clearInterval(id);
  }, [activeSource?.id, activeSource?.providerId, hasPermanentError, isRetrying, resumeAtSeconds]);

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

  const setNativeEmbedMode = (active: boolean) => {
    const bridge = (window as unknown as { PlayPlusNative?: { setEmbedMode?: (a: boolean) => void } }).PlayPlusNative;
    bridge?.setEmbedMode?.(active);
  };

  const focusEmbed = useCallback(() => {
    const frame = iframeRef.current;
    if (!frame) return;
    frame.focus();
    try {
      frame.contentWindow?.focus();
    } catch {
      // cross-origin: focusing the element is enough
    }
    setNativeEmbedMode(true);
  }, []);

  const returnToControls = useCallback(() => {
    setNativeEmbedMode(false);
    setHudVisible(true);
    if (hudTimerRef.current) window.clearTimeout(hudTimerRef.current);
    window.requestAnimationFrame(() => {
      const btn =
        containerRef.current?.querySelector<HTMLElement>('[data-tv-key="player-resume-embed"]') ??
        containerRef.current?.querySelector<HTMLElement>('.pp-player-header [data-tv-focus="true"]') ??
        containerRef.current?.querySelector<HTMLElement>('[data-tv-autofocus="true"], [data-tv-focus="true"]');
      btn?.focus({ preventScroll: true });
    });
  }, []);

  const closeSettingsAndRefocus = useCallback(() => {
    setSettingsOpen(false);
    window.requestAnimationFrame(() => {
      const btn =
        containerRef.current?.querySelector<HTMLElement>('[data-tv-key="player-settings-btn"]') ??
        containerRef.current?.querySelector<HTMLElement>('.pp-player-header [data-tv-focus="true"]');
      btn?.focus({ preventScroll: true });
    });
  }, []);

  useEffect(() => {
    return () => setNativeEmbedMode(false);
  }, []);

  useEffect(() => {
    const onFocusIn = () => {
      if (document.activeElement?.tagName !== 'IFRAME') {
        setNativeEmbedMode(false);
      }
    };
    document.addEventListener('focusin', onFocusIn);
    return () => document.removeEventListener('focusin', onFocusIn);
  }, []);

  const toggleEmbedPlayback = useCallback(() => {
    if (activeSource?.providerId === 'bingeapi') {
      try {
        iframeRef.current?.contentWindow?.postMessage(JSON.stringify({ source: 'bingeapi_host', command: 'toggle' }), '*');
      } catch {
        // ignore cross-origin postMessage errors
      }
      setPlaying((p) => !p);
      return;
    }

    const prevFocus = document.activeElement as HTMLElement | null;
    const frame = iframeRef.current;
    frame?.focus();
    const bridge = (
      window as unknown as {
        PlayPlusNative?: { sendSpaceKey?: () => void; tapCenter?: () => void };
      }
    ).PlayPlusNative;
    if (bridge?.sendSpaceKey) {
      bridge.sendSpaceKey();
    } else {
      bridge?.tapCenter?.();
    }
    if (prevFocus && prevFocus !== frame && hudVisible) {
      window.setTimeout(() => prevFocus.focus({ preventScroll: true }), 120);
    }
    setPlaying((p) => !p);
  }, [activeSource?.providerId, hudVisible]);

  const seekEmbed = useCallback(
    (delta: number) => {
      const target = Math.max(0, Math.floor(currentTime + delta));
      if (activeSource?.providerId === 'bingeapi') {
        try {
          iframeRef.current?.contentWindow?.postMessage(
            JSON.stringify({ source: 'bingeapi_host', command: 'seek', time: target }),
            '*',
          );
        } catch {
          // ignore cross-origin postMessage errors
        }
        setCurrentTime(target);
        return;
      }

      const prevFocus = document.activeElement as HTMLElement | null;
      const frame = iframeRef.current;
      frame?.focus();
      const bridge = (window as unknown as { PlayPlusNative?: { sendSeekKey?: (forward: boolean) => void } }).PlayPlusNative;
      bridge?.sendSeekKey?.(delta > 0);
      if (prevFocus && prevFocus !== frame && hudVisible) {
        window.setTimeout(() => prevFocus.focus({ preventScroll: true }), 120);
      }
      setCurrentTime(target);
    },
    [activeSource?.providerId, currentTime, hudVisible],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const kc = e.keyCode;
      if (e.key === 'ContextMenu' || kc === 82 || kc === 93) {
        e.preventDefault();
        e.stopImmediatePropagation();
        setNativeEmbedMode(false);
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
        else onClose();
        return;
      }

      if (activeSource?.kind === 'embed') {
        if (e.key === 'MediaPlayPause' || e.key === 'PlayPause' || kc === 85 || kc === 179) {
          e.preventDefault();
          e.stopImmediatePropagation();
          toggleEmbedPlayback();
          return;
        }
        if (e.key === 'MediaFastForward' || kc === 90) {
          e.preventDefault();
          e.stopImmediatePropagation();
          seekEmbed(10);
          return;
        }
        if (e.key === 'MediaRewind' || kc === 89) {
          e.preventDefault();
          e.stopImmediatePropagation();
          seekEmbed(-10);
          return;
        }

        if (!settingsOpen && isFullscreen) {
          if (!hudVisible) {
            if (e.key === 'Enter' || e.key === ' ' || kc === 13 || kc === 23) {
              e.preventDefault();
              e.stopImmediatePropagation();
              toggleEmbedPlayback();
              return;
            }
            if (e.key === 'ArrowLeft' || kc === 21) {
              e.preventDefault();
              e.stopImmediatePropagation();
              seekEmbed(-10);
              return;
            }
            if (e.key === 'ArrowRight' || kc === 22) {
              e.preventDefault();
              e.stopImmediatePropagation();
              seekEmbed(10);
              return;
            }
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || kc === 19 || kc === 20) {
              e.preventDefault();
              e.stopImmediatePropagation();
              returnToControls();
              scheduleHudAutoHide();
              return;
            }
          } else {
            // HUD is visible: reset auto-hide timer on any navigation; Down hides HUD back to fullscreen movie
            if (e.key === 'ArrowDown' || kc === 20) {
              e.preventDefault();
              e.stopImmediatePropagation();
              setHudVisible(false);
              return;
            }
            if (e.key === 'ArrowUp' || kc === 19) {
              e.preventDefault();
              e.stopImmediatePropagation();
              scheduleHudAutoHide();
              return;
            }
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || kc === 21 || kc === 22) {
              scheduleHudAutoHide();
            }
          }
        }
        return;
      }

      if (!videoRef.current) return;
      if (e.key === ' ' || e.key === 'MediaPlayPause' || e.key === 'PlayPause' || kc === 85 || kc === 179) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (videoRef.current.paused) videoRef.current.play().catch(() => undefined);
        else videoRef.current.pause();
        bumpHud();
      } else if (e.key === 'MediaPlay' || kc === 126) {
        e.preventDefault();
        videoRef.current.play().catch(() => undefined);
        bumpHud();
      } else if (e.key === 'MediaPause' || kc === 127) {
        e.preventDefault();
        videoRef.current.pause();
        bumpHud();
      } else if (e.key === 'f' || e.key === 'F') {
        toggleFullscreen();
      } else if (e.key === 'm' || e.key === 'M') {
        videoRef.current.muted = !videoRef.current.muted;
        setMuted(videoRef.current.muted);
      } else if (e.key === 'MediaFastForward' || kc === 90) {
        e.preventDefault();
        videoRef.current.currentTime = Math.min(videoRef.current.duration || 0, videoRef.current.currentTime + 10);
        bumpHud();
      } else if (e.key === 'MediaRewind' || kc === 89) {
        e.preventDefault();
        videoRef.current.currentTime = Math.max(0, videoRef.current.currentTime - 10);
        bumpHud();
      } else if (!settingsOpen && isFullscreen) {
        if (!hudVisible) {
          if (e.key === 'Enter' || kc === 13 || kc === 23) {
            e.preventDefault();
            e.stopImmediatePropagation();
            if (videoRef.current.paused) videoRef.current.play().catch(() => undefined);
            else videoRef.current.pause();
            bumpHud();
          } else if (e.key === 'ArrowLeft' || kc === 21) {
            e.preventDefault();
            e.stopImmediatePropagation();
            videoRef.current.currentTime = Math.max(0, videoRef.current.currentTime - 10);
            bumpHud();
          } else if (e.key === 'ArrowRight' || kc === 22) {
            e.preventDefault();
            e.stopImmediatePropagation();
            videoRef.current.currentTime = Math.min(videoRef.current.duration || 0, videoRef.current.currentTime + 10);
            bumpHud();
          } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || kc === 19 || kc === 20) {
            e.preventDefault();
            e.stopImmediatePropagation();
            bumpHud();
            window.requestAnimationFrame(() => {
              const btn = containerRef.current?.querySelector<HTMLElement>('.pp-video-controls [data-tv-autofocus="true"], .pp-player-header [data-tv-focus="true"]');
              btn?.focus({ preventScroll: true });
            });
          }
        } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown' || (kc >= 19 && kc <= 22)) {
          scheduleHudAutoHide();
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [
    activeSource?.kind,
    bumpHud,
    closeSettingsAndRefocus,
    hudVisible,
    isFullscreen,
    onClose,
    returnToControls,
    scheduleHudAutoHide,
    seekEmbed,
    settingsOpen,
    startFullscreen,
    toggleEmbedPlayback,
    toggleFullscreen,
  ]);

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

    return () => {
      window.clearTimeout(watchdog);
      video.removeEventListener('playing', markReady);
      if (video.duration > 0 && video.currentTime > 5) {
        persistProgress(video.currentTime, video.duration);
      }
      if (hls) hls.destroy();
    };
  }, [activeSource, handleSourceFailure, persistProgress, resumeAtSeconds]);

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

  const seekBy = (delta: number) => {
    const v = videoRef.current;
    if (!v) return;
    const next = Math.max(0, Math.min(v.duration || Number.MAX_SAFE_INTEGER, v.currentTime + delta));
    v.currentTime = next;
    setCurrentTime(next);
  };

  const inWatchlist = isInList(media.type, media.id, 'watchlist');
  const isFavorite = isInList(media.type, media.id, 'favorite');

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
      {/* Top Bar */}
      <header className="pp-player-header">
        <button
          type="button"
          data-tv-focus="true"
          className="pp-icon-btn"
          onClick={onClose}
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
        {isFullscreen && activeSource?.kind === 'embed' && (
          <>
            <button
              type="button"
              data-tv-focus="true"
              className="pp-btn-secondary pp-btn-sm"
              style={{ height: 32, fontSize: 12 }}
              onClick={() => seekEmbed(-10)}
              title="-10s"
            >
              -10s
            </button>
            <button
              type="button"
              data-tv-focus="true"
              data-tv-autofocus="true"
              data-tv-key="player-resume-embed"
              className="pp-btn-primary pp-btn-sm"
              style={{ height: 32, fontSize: 12 }}
              onClick={toggleEmbedPlayback}
              title={lang === 'es' ? 'Pausar o reanudar' : 'Play or pause'}
            >
              {playing ? <PauseIcon style={{ width: 13, height: 13 }} /> : <PlayIcon style={{ width: 13, height: 13 }} />}
              <span>{playing ? (lang === 'es' ? 'Pausar' : 'Pause') : (lang === 'es' ? 'Reproducir' : 'Play')}</span>
            </button>
            <button
              type="button"
              data-tv-focus="true"
              className="pp-btn-secondary pp-btn-sm"
              style={{ height: 32, fontSize: 12 }}
              onClick={() => seekEmbed(10)}
              title="+10s"
            >
              +10s
            </button>
          </>
        )}
        {sources.length > 0 && (
          <>
            <button
              type="button"
              data-tv-focus="true"
              className="pp-btn-secondary pp-btn-sm"
              style={{ height: 32, fontSize: 12 }}
              onClick={() => {
                const audioOrder: AudioLanguageCode[] = ['es-419', 'es-ES', 'en'];
                const available = audioOrder.filter((code) => sources.some((s) => s.audioLanguage === code));
                if (available.length <= 1) {
                  setSettingsOpen(true);
                  return;
                }
                const curIdx = available.indexOf(activeSource?.audioLanguage ?? 'es-419');
                const nextLang = available[(curIdx + 1) % available.length];
                const matchIdx = sources.findIndex((s) => s.audioLanguage === nextLang);
                if (matchIdx >= 0) {
                  const targetResume = currentTime > 5 ? Math.max(0, Math.floor(currentTime - 5)) : resumeAtSeconds;
                  setResumeAtSeconds(targetResume);
                  setCurrentTime(targetResume);
                  if (duration > 0) persistProgress(targetResume, duration);
                  setUserSourceIndex(matchIdx);
                  updatePrefs({ preferredAudio: nextLang, lastProvider: sources[matchIdx].providerId });
                }
              }}
              title={lang === 'es' ? 'Cambiar idioma de audio' : 'Switch audio language'}
            >
              <span>
                {lang === 'es' ? 'Idioma' : 'Audio'}:{' '}
                {activeSource?.audioLanguage === 'es-419' || activeSource?.audioLanguage === 'es-ES'
                  ? 'Español'
                  : 'Inglés'}
              </span>
            </button>
          </>
        )}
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
          onClick={onClose}
          aria-label={copy.actions.close}
        >
          <CloseIcon />
        </button>
      </header>

      {/* 16:9 Netflix-style Video Stage (expands to full height when fullscreen is toggled) */}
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
          activeSource.kind === 'embed' ? (
            <iframe
              ref={iframeRef}
              key={`${activeSource.url}-${resumeAtSeconds}`}
              tabIndex={-1}
              src={(() => {
                if (resumeAtSeconds <= 5) return activeSource.url;
                const sep = activeSource.url.includes('?') ? '&' : '?';
                const t = Math.floor(resumeAtSeconds);
                if (activeSource.providerId === 'unlimplay') return `${activeSource.url}${sep}ulp_t=${t}`;
                return `${activeSource.url}${sep}t=${t}`;
              })()}
              title={media.title}
              style={{ width: '100%', height: '100%', border: 0, background: '#000' }}
              allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
              allowFullScreen
              onLoad={() => {
                if (activeSource.providerId === 'unlimplay') {
                  const sendUlpGo = () => {
                    try {
                      iframeRef.current?.contentWindow?.postMessage({ type: 'ulp:go' }, '*');
                    } catch {
                      // ignore cross-origin error
                    }
                  };
                  sendUlpGo();
                  for (const delay of [250, 750, 1500, 2600, 4200]) {
                    window.setTimeout(sendUlpGo, delay);
                  }
                }
                if (startFullscreen) {
                  focusEmbed();
                  setHudVisible(false);
                  window.setTimeout(() => {
                    const bridge = (window as unknown as { PlayPlusNative?: { tapCenter?: () => void } }).PlayPlusNative;
                    bridge?.tapCenter?.();
                  }, 1100);
                }
              }}
              onError={handleSourceFailure}
            />
          ) : (
            <div style={{ position: 'relative', width: '100%', height: '100%', display: 'flex', alignItems: 'center' }}>
              <video
                ref={videoRef}
                playsInline
                onClick={togglePlay}
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                onTimeUpdate={handleTimeUpdate}
                onEnded={() => persistProgress(duration, duration, true)}
                style={{ width: '100%', height: '100%', maxHeight: '100%', background: '#000', cursor: 'pointer' }}
              >
                {activeSource.subtitles.map((sub) => (
                  <track key={sub.lang} kind="subtitles" srcLang={sub.lang} label={sub.label} src={sub.url} />
                ))}
              </video>

              <div
                className="pp-video-controls"
                style={{
                  position: 'absolute',
                  left: 0,
                  right: 0,
                  bottom: 0,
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
                  max={duration || 100}
                  value={currentTime}
                  onChange={(e) => {
                    const t = Number(e.target.value);
                    if (videoRef.current) videoRef.current.currentTime = t;
                    setCurrentTime(t);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowLeft' || e.keyCode === 21) {
                      e.preventDefault();
                      e.stopPropagation();
                      seekBy(-10);
                    } else if (e.key === 'ArrowRight' || e.keyCode === 22) {
                      e.preventDefault();
                      e.stopPropagation();
                      seekBy(10);
                    }
                  }}
                  aria-label="Seek"
                  style={{ width: '100%', accentColor: '#ffffff', cursor: 'pointer' }}
                />
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 13 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <button
                      type="button"
                      data-tv-focus="true"
                      className="pp-icon-btn"
                      onClick={() => seekBy(-10)}
                      aria-label="Rewind 10 seconds"
                      title="-10s"
                      style={{ width: 'auto', padding: '0 10px', fontSize: 12, fontWeight: 700 }}
                    >
                      -10s
                    </button>
                    <button
                      type="button"
                      data-tv-focus="true"
                      data-tv-autofocus="true"
                      className="pp-icon-btn"
                      onClick={togglePlay}
                      aria-label="Play or pause"
                    >
                      {playing ? <PauseIcon /> : <PlayIcon />}
                    </button>
                    <button
                      type="button"
                      data-tv-focus="true"
                      className="pp-icon-btn"
                      onClick={() => seekBy(10)}
                      aria-label="Forward 10 seconds"
                      title="+10s"
                      style={{ width: 'auto', padding: '0 10px', fontSize: 12, fontWeight: 700 }}
                    >
                      +10s
                    </button>
                    <button
                      type="button"
                      data-tv-focus="true"
                      className="pp-icon-btn"
                      onClick={toggleMute}
                      aria-label="Mute"
                    >
                      <VolumeIcon muted={muted} />
                    </button>
                    <span style={{ color: 'var(--text-silver)', fontVariantNumeric: 'tabular-nums' }}>
                      {formatDurationSeconds(currentTime)} / {formatDurationSeconds(duration)}
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <span className="pp-badge">{activeSource.label}</span>
                    {activeSource.subtitles.length > 0 && (
                      <button
                        type="button"
                        data-tv-focus="true"
                        className="pp-icon-btn"
                        style={{ width: 'auto', padding: '0 8px', fontSize: 11.5, fontWeight: 700 }}
                        onClick={() => {
                          const v = videoRef.current;
                          if (!v || !v.textTracks.length) return;
                          const anyOn = Array.from(v.textTracks).some((t) => t.mode === 'showing');
                          for (let i = 0; i < v.textTracks.length; i++) {
                            v.textTracks[i].mode = !anyOn && i === 0 ? 'showing' : 'disabled';
                          }
                        }}
                        aria-label="Subtitles"
                        title={lang === 'es' ? 'Subtítulos' : 'Subtitles'}
                      >
                        CC
                      </button>
                    )}
                    <button
                      type="button"
                      data-tv-focus="true"
                      className="pp-icon-btn"
                      onClick={toggleFullscreen}
                      aria-label="Fullscreen"
                    >
                      <FullscreenIcon />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )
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
            bottom: 24,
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

      {/* Apple TV-Inspired Audio, Subtitles & Quality Settings Menu */}
      {settingsOpen && (
        <div
          data-tv-scope="true"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 95,
            background: 'rgba(0, 0, 0, 0.72)',
            backdropFilter: 'blur(18px)',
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
                {(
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
                            const targetResume = currentTime > 5 ? Math.max(0, Math.floor(currentTime - 5)) : resumeAtSeconds;
                            setResumeAtSeconds(targetResume);
                            setCurrentTime(targetResume);
                            if (duration > 0) persistProgress(targetResume, duration);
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

            {/* SUBTITLES */}
            <section style={{ display: 'flex', flexDirection: 'column', gap: 10, borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: 14 }}>
              <div style={{ fontSize: 11.5, fontWeight: 700, letterSpacing: '0.08em', color: '#9ca3af' }}>
                {lang === 'es' ? 'SUBTÍTULOS' : 'SUBTITLES'}
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {[
                  { code: 'off', label: 'Off' },
                  { code: 'es', label: 'Español' },
                  { code: 'en', label: 'English' },
                  { code: 'pt', label: 'Português' },
                ].map((sub) => {
                  const isSelected = prefs.preferredSubtitles === sub.code;
                  return (
                    <button
                      key={sub.code}
                      type="button"
                      data-tv-focus="true"
                      className={`pp-server-pill ${isSelected ? 'is-active' : ''}`}
                      onClick={() => {
                        updatePrefs({ preferredSubtitles: sub.code });
                        const v = videoRef.current;
                        if (v && v.textTracks.length) {
                          for (let i = 0; i < v.textTracks.length; i++) {
                            const t = v.textTracks[i];
                            t.mode = sub.code !== 'off' && t.language.startsWith(sub.code) ? 'showing' : 'disabled';
                          }
                        }
                        closeSettingsAndRefocus();
                      }}
                    >
                      {isSelected && '✓ '}
                      {sub.label}
                    </button>
                  );
                })}
              </div>
            </section>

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
