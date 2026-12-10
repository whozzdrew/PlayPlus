import type { PlaybackSource } from '@shared/types';
import type Hls from 'hls.js';

export type PlayerState = 'idle' | 'loading' | 'playing' | 'paused' | 'ended' | 'error';

export interface CaptionTrack {
  id: string;
  label: string;
  language?: string;
  active: boolean;
}

export interface AudioTrack {
  id: string;
  label: string;
  language?: string;
  active: boolean;
}

export interface PlayerAdapterCapabilities {
  captions: boolean;
  audio: boolean;
  seek: boolean;
  duration: boolean;
}

export interface PlayerAdapterEvents {
  onReady?: () => void;
  onStateChange?: (state: PlayerState) => void;
  onTimeUpdate?: (currentTime: number, duration: number) => void;
  onError?: (message?: string) => void;
  onTracksChange?: () => void;
}

export interface PlayerAdapter {
  readonly providerId: string;
  readonly capabilities: PlayerAdapterCapabilities;
  play(): void;
  pause(): void;
  togglePlay(): void;
  seek(deltaSeconds: number): void;
  seekTo(seconds: number): void;
  getCurrentTime(): number;
  getDuration(): number;
  getCaptionTracks(): CaptionTrack[];
  setCaptionTrack(id: string | null): void;
  getAudioTracks(): AudioTrack[];
  setAudioTrack(id: string): void;
  destroy(): void;
}

interface NativeBridge {
  sendSpaceKey?: () => void;
  sendSeekKey?: (forward: boolean) => void;
  tapCenter?: () => void;
}

function getNativeBridge(): NativeBridge | undefined {
  return (window as unknown as { PlayPlusNative?: NativeBridge }).PlayPlusNative;
}

/**
 * Builds the iframe src with native controls disabled where the provider supports it,
 * plus resume timestamp when > 5 seconds.
 */
export function buildEmbedUrl(source: PlaybackSource, resumeAtSeconds: number): string {
  let url = source.url;
  const appendParam = (key: string, value: string) => {
    if (new RegExp(`[?&]${key}=`).test(url)) return;
    url += (url.includes('?') ? '&' : '?') + `${key}=${encodeURIComponent(value)}`;
  };

  if (/youtube\.com|youtu\.be/i.test(url)) {
    appendParam('controls', '0');
    appendParam('disablekb', '1');
    appendParam('enablejsapi', '1');
    appendParam('rel', '0');
    appendParam('modestbranding', '1');
  } else if (source.providerId === 'bingeapi') {
    appendParam('controls', '0');
  }

  if (resumeAtSeconds > 5) {
    const t = String(Math.floor(resumeAtSeconds));
    if (source.providerId === 'unlimplay') {
      appendParam('ulp_t', t);
    } else if (/youtube\.com|youtu\.be/i.test(url)) {
      appendParam('start', t);
    } else {
      appendParam('t', t);
    }
  }
  return url;
}

/**
 * Sends a native WebView keystroke to a cross-origin iframe that lacks a postMessage command API,
 * while immediately restoring focus back to our React control bar so focus never lives in the iframe.
 */
function dispatchIframeKeyFallback(
  iframe: HTMLIFrameElement | null,
  action: 'toggle' | 'seekForward' | 'seekBackward',
) {
  const bridge = getNativeBridge();
  if (!bridge) return;
  const prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  if (iframe) iframe.focus({ preventScroll: true });
  if (action === 'toggle') {
    if (bridge.sendSpaceKey) bridge.sendSpaceKey();
    else bridge.tapCenter?.();
  } else {
    bridge.sendSeekKey?.(action === 'seekForward');
  }
  if (prevFocus && prevFocus !== iframe) {
    window.setTimeout(() => {
      if (prevFocus.isConnected) prevFocus.focus({ preventScroll: true });
    }, 90);
  }
}

/** Adapter for native HTML5 <video> + optional hls.js (full captions, audio tracks, exact seek). */
export class NativeVideoAdapter implements PlayerAdapter {
  readonly providerId: string;
  private video: HTMLVideoElement;
  private hls: Hls | null;
  private events: PlayerAdapterEvents;
  private state: PlayerState = 'loading';
  private activeCaptionId: string | null = null;

  constructor(providerId: string, video: HTMLVideoElement, hls: Hls | null, events: PlayerAdapterEvents) {
    this.providerId = providerId;
    this.video = video;
    this.hls = hls;
    this.events = events;

    this.video.addEventListener('loadedmetadata', this.handleReady);
    this.video.addEventListener('canplay', this.handleReady);
    this.video.addEventListener('play', this.handlePlay);
    this.video.addEventListener('pause', this.handlePause);
    this.video.addEventListener('ended', this.handleEnded);
    this.video.addEventListener('timeupdate', this.handleTimeUpdate);
    this.video.addEventListener('error', this.handleError);
    this.video.textTracks?.addEventListener?.('change', this.handleTracksChange);
  }

  get capabilities(): PlayerAdapterCapabilities {
    return {
      captions: this.getCaptionTracks().length > 0,
      audio: this.getAudioTracks().length > 1,
      seek: true,
      duration: true,
    };
  }

  private setState(next: PlayerState) {
    if (this.state === next) return;
    this.state = next;
    this.events.onStateChange?.(next);
  }

  private handleReady = () => {
    this.events.onReady?.();
    this.events.onTracksChange?.();
  };

  private handlePlay = () => this.setState('playing');
  private handlePause = () => this.setState('paused');
  private handleEnded = () => {
    this.setState('ended');
    const dur = this.getDuration();
    if (dur > 0) this.events.onTimeUpdate?.(dur, dur);
  };
  private handleTimeUpdate = () => {
    this.events.onTimeUpdate?.(this.getCurrentTime(), this.getDuration());
  };
  private handleError = () => {
    this.setState('error');
    this.events.onError?.('Video playback error');
  };
  private handleTracksChange = () => {
    this.events.onTracksChange?.();
  };

  play() {
    this.video.play().catch(() => undefined);
  }

  pause() {
    this.video.pause();
  }

  togglePlay() {
    if (this.video.paused) this.play();
    else this.pause();
  }

  seek(deltaSeconds: number) {
    this.seekTo(this.getCurrentTime() + deltaSeconds);
  }

  seekTo(seconds: number) {
    const dur = this.getDuration();
    const clamped = Math.max(0, dur > 0 ? Math.min(dur, seconds) : seconds);
    this.video.currentTime = clamped;
    this.events.onTimeUpdate?.(clamped, dur);
  }

  getCurrentTime(): number {
    return Number.isFinite(this.video.currentTime) ? this.video.currentTime : 0;
  }

  getDuration(): number {
    return Number.isFinite(this.video.duration) && this.video.duration > 0 ? this.video.duration : 0;
  }

  getCaptionTracks(): CaptionTrack[] {
    if (this.hls && this.hls.subtitleTracks && this.hls.subtitleTracks.length > 0) {
      return this.hls.subtitleTracks.map((t, idx) => ({
        id: `hls-sub-${idx}`,
        label: t.name || t.lang || `Sub ${idx + 1}`,
        language: t.lang,
        active: this.hls?.subtitleTrack === idx,
      }));
    }
    const tracks: CaptionTrack[] = [];
    for (let i = 0; i < this.video.textTracks.length; i++) {
      const t = this.video.textTracks[i];
      tracks.push({
        id: `tt-${i}`,
        label: t.label || t.language || `Sub ${i + 1}`,
        language: t.language || undefined,
        active: t.mode === 'showing' || this.activeCaptionId === `tt-${i}`,
      });
    }
    return tracks;
  }

  setCaptionTrack(id: string | null) {
    this.activeCaptionId = id;
    if (this.hls && this.hls.subtitleTracks && this.hls.subtitleTracks.length > 0) {
      if (!id) {
        this.hls.subtitleTrack = -1;
        this.hls.subtitleDisplay = false;
      } else {
        const idx = Number(id.replace('hls-sub-', ''));
        if (Number.isInteger(idx) && idx >= 0 && idx < this.hls.subtitleTracks.length) {
          this.hls.subtitleTrack = idx;
          this.hls.subtitleDisplay = true;
        }
      }
      this.events.onTracksChange?.();
      return;
    }
    for (let i = 0; i < this.video.textTracks.length; i++) {
      this.video.textTracks[i].mode = id === `tt-${i}` ? 'showing' : 'disabled';
    }
    this.events.onTracksChange?.();
  }

  getAudioTracks(): AudioTrack[] {
    if (!this.hls || !this.hls.audioTracks || this.hls.audioTracks.length <= 1) return [];
    return this.hls.audioTracks.map((t, idx) => ({
      id: `hls-aud-${idx}`,
      label: t.name || t.lang || `Audio ${idx + 1}`,
      language: t.lang,
      active: this.hls?.audioTrack === idx,
    }));
  }

  setAudioTrack(id: string) {
    if (!this.hls || !this.hls.audioTracks) return;
    const idx = Number(id.replace('hls-aud-', ''));
    if (Number.isInteger(idx) && idx >= 0 && idx < this.hls.audioTracks.length) {
      this.hls.audioTrack = idx;
      this.events.onTracksChange?.();
    }
  }

  destroy() {
    this.video.removeEventListener('loadedmetadata', this.handleReady);
    this.video.removeEventListener('canplay', this.handleReady);
    this.video.removeEventListener('play', this.handlePlay);
    this.video.removeEventListener('pause', this.handlePause);
    this.video.removeEventListener('ended', this.handleEnded);
    this.video.removeEventListener('timeupdate', this.handleTimeUpdate);
    this.video.removeEventListener('error', this.handleError);
    this.video.textTracks?.removeEventListener?.('change', this.handleTracksChange);
  }
}

/** Adapter for BingeAPI embed (documented postMessage host API). */
export class BingeApiAdapter implements PlayerAdapter {
  readonly providerId = 'bingeapi';
  readonly capabilities: PlayerAdapterCapabilities = {
    captions: false,
    audio: false,
    seek: true,
    duration: true,
  };
  private getIframe: () => HTMLIFrameElement | null;
  private events: PlayerAdapterEvents;
  private currentTime: number;
  private duration = 0;
  private playing = true;

  constructor(getIframe: () => HTMLIFrameElement | null, events: PlayerAdapterEvents, initialTime = 0) {
    this.getIframe = getIframe;
    this.events = events;
    this.currentTime = initialTime;
    window.addEventListener('message', this.onMessage);
  }

  private post(payload: Record<string, unknown>) {
    try {
      this.getIframe()?.contentWindow?.postMessage(JSON.stringify({ source: 'bingeapi_host', ...payload }), '*');
    } catch {
      // ignore cross-origin postMessage errors
    }
  }

  private onMessage = (event: MessageEvent) => {
    try {
      const data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
      if (data?.source !== 'bingeapi_player') return;
      if (data.event === 'ready') {
        this.events.onReady?.();
      } else if (data.event === 'duration' && typeof data.info === 'number' && data.info > 0) {
        this.duration = data.info;
        this.events.onTimeUpdate?.(this.currentTime, this.duration);
      } else if (data.event === 'time' && typeof data.info === 'number') {
        this.currentTime = data.info;
        this.events.onTimeUpdate?.(this.currentTime, this.duration);
      } else if (data.event === 'play') {
        this.playing = true;
        this.events.onStateChange?.('playing');
      } else if (data.event === 'pause') {
        this.playing = false;
        this.events.onStateChange?.('paused');
      } else if (data.event === 'ended') {
        this.playing = false;
        this.events.onStateChange?.('ended');
      } else if (data.event === 'error' && String(data.info || '').toLowerCase().includes('no sources')) {
        this.events.onStateChange?.('error');
        this.events.onError?.(String(data.info));
      }
    } catch {
      // ignore unrelated messages
    }
  };

  play() {
    if (!this.playing) this.togglePlay();
  }

  pause() {
    if (this.playing) this.togglePlay();
  }

  togglePlay() {
    this.post({ command: 'toggle' });
    this.playing = !this.playing;
    this.events.onStateChange?.(this.playing ? 'playing' : 'paused');
  }

  seek(deltaSeconds: number) {
    this.seekTo(this.currentTime + deltaSeconds);
  }

  seekTo(seconds: number) {
    const target = Math.max(0, this.duration > 0 ? Math.min(this.duration, Math.floor(seconds)) : Math.floor(seconds));
    this.post({ command: 'seek', time: target });
    this.currentTime = target;
    this.events.onTimeUpdate?.(this.currentTime, this.duration);
  }

  getCurrentTime() {
    return this.currentTime;
  }

  getDuration() {
    return this.duration;
  }

  getCaptionTracks(): CaptionTrack[] {
    return [];
  }
  setCaptionTrack() {
    // unsupported
  }
  getAudioTracks(): AudioTrack[] {
    return [];
  }
  setAudioTrack() {
    // unsupported
  }

  destroy() {
    window.removeEventListener('message', this.onMessage);
  }
}

/** Adapter for FacilitoPlay embed (listens to postMessage telemetry, uses safe native key fallback). */
export class FacilitoPlayAdapter implements PlayerAdapter {
  readonly providerId = 'facilitoplay';
  readonly capabilities: PlayerAdapterCapabilities = {
    captions: false,
    audio: false,
    seek: true,
    duration: true,
  };
  private getIframe: () => HTMLIFrameElement | null;
  private events: PlayerAdapterEvents;
  private currentTime: number;
  private duration = 0;
  private playing = true;
  private ready = false;
  private watchdog: number | null = null;

  constructor(getIframe: () => HTMLIFrameElement | null, events: PlayerAdapterEvents, initialTime = 0) {
    this.getIframe = getIframe;
    this.events = events;
    this.currentTime = initialTime;
    window.addEventListener('message', this.onMessage);
    this.watchdog = window.setTimeout(() => {
      if (!this.ready) {
        this.events.onStateChange?.('error');
        this.events.onError?.('FacilitoPlay load timeout');
      }
    }, 8000);
  }

  private onMessage = (event: MessageEvent) => {
    if (event.origin !== 'https://facilitoplay.com') return;
    try {
      const data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
      if (data?.source !== 'facilitoplay') return;
      if (data.event === 'unavailable' || data.event === 'error') {
        this.events.onStateChange?.('error');
        this.events.onError?.(String(data.event));
        return;
      }
      if (!this.ready && (data.event === 'ready' || data.event === 'play' || data.event === 'time')) {
        this.ready = true;
        this.events.onReady?.();
      }
      if (typeof data.duration === 'number' && data.duration > 0) this.duration = data.duration;
      if (typeof data.currentTime === 'number') this.currentTime = data.currentTime;
      if (data.event === 'play') {
        this.playing = true;
        this.events.onStateChange?.('playing');
      } else if (data.event === 'pause') {
        this.playing = false;
        this.events.onStateChange?.('paused');
        this.events.onTimeUpdate?.(this.currentTime, this.duration);
      } else if (data.event === 'time') {
        this.events.onTimeUpdate?.(this.currentTime, this.duration);
      } else if (data.event === 'ended') {
        this.playing = false;
        this.events.onStateChange?.('ended');
      }
    } catch {
      // ignore unrelated messages
    }
  };

  play() {
    if (!this.playing) this.togglePlay();
  }

  pause() {
    if (this.playing) this.togglePlay();
  }

  togglePlay() {
    dispatchIframeKeyFallback(this.getIframe(), 'toggle');
    this.playing = !this.playing;
    this.events.onStateChange?.(this.playing ? 'playing' : 'paused');
  }

  seek(deltaSeconds: number) {
    dispatchIframeKeyFallback(this.getIframe(), deltaSeconds >= 0 ? 'seekForward' : 'seekBackward');
    this.currentTime = Math.max(
      0,
      this.duration > 0 ? Math.min(this.duration, this.currentTime + deltaSeconds) : this.currentTime + deltaSeconds,
    );
    this.events.onTimeUpdate?.(this.currentTime, this.duration);
  }

  seekTo(seconds: number) {
    this.seek(seconds - this.currentTime);
  }

  getCurrentTime() {
    return this.currentTime;
  }

  getDuration() {
    return this.duration;
  }

  getCaptionTracks(): CaptionTrack[] {
    return [];
  }
  setCaptionTrack() {
    // unsupported
  }
  getAudioTracks(): AudioTrack[] {
    return [];
  }
  setAudioTrack() {
    // unsupported
  }

  destroy() {
    if (this.watchdog !== null) window.clearTimeout(this.watchdog);
    window.removeEventListener('message', this.onMessage);
  }
}

/** Adapter for UnLimPlay iframe fallback (ulp:go pulses + progress telemetry + safe key fallback). */
export class UnLimPlayAdapter implements PlayerAdapter {
  readonly providerId = 'unlimplay';
  readonly capabilities: PlayerAdapterCapabilities = {
    captions: false,
    audio: false,
    seek: true,
    duration: true,
  };
  private getIframe: () => HTMLIFrameElement | null;
  private events: PlayerAdapterEvents;
  private currentTime: number;
  private duration = 0;
  private playing = true;
  private pulseId: number | null = null;

  constructor(getIframe: () => HTMLIFrameElement | null, events: PlayerAdapterEvents, initialTime = 0) {
    this.getIframe = getIframe;
    this.events = events;
    this.currentTime = initialTime;
    window.addEventListener('message', this.onMessage);

    let ticks = 0;
    const pulse = () => {
      try {
        this.getIframe()?.contentWindow?.postMessage({ type: 'ulp:go' }, '*');
      } catch {
        // ignore cross-origin postMessage errors
      }
    };
    pulse();
    this.pulseId = window.setInterval(() => {
      ticks += 1;
      pulse();
      if (ticks >= 20 && this.pulseId !== null) {
        window.clearInterval(this.pulseId);
        this.pulseId = null;
      }
    }, 700);
  }

  private onMessage = (event: MessageEvent) => {
    if (event.origin !== 'https://unlimplay.com') return;
    try {
      const data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
      if (!data) return;
      if (data.event === 'unavailable') {
        this.events.onStateChange?.('error');
        this.events.onError?.('UnLimPlay unavailable');
        return;
      }
      if (data.type === 'progress' && typeof data.t === 'number' && typeof data.d === 'number' && data.d > 0) {
        this.currentTime = data.t;
        this.duration = data.d;
        this.events.onReady?.();
        this.events.onTimeUpdate?.(this.currentTime, this.duration);
        if (data.ended) {
          this.playing = false;
          this.events.onStateChange?.('ended');
        }
      }
    } catch {
      // ignore
    }
  };

  play() {
    if (!this.playing) this.togglePlay();
  }

  pause() {
    if (this.playing) this.togglePlay();
  }

  togglePlay() {
    dispatchIframeKeyFallback(this.getIframe(), 'toggle');
    this.playing = !this.playing;
    this.events.onStateChange?.(this.playing ? 'playing' : 'paused');
  }

  seek(deltaSeconds: number) {
    dispatchIframeKeyFallback(this.getIframe(), deltaSeconds >= 0 ? 'seekForward' : 'seekBackward');
    this.currentTime = Math.max(
      0,
      this.duration > 0 ? Math.min(this.duration, this.currentTime + deltaSeconds) : this.currentTime + deltaSeconds,
    );
    this.events.onTimeUpdate?.(this.currentTime, this.duration);
  }

  seekTo(seconds: number) {
    this.seek(seconds - this.currentTime);
  }

  getCurrentTime() {
    return this.currentTime;
  }

  getDuration() {
    return this.duration;
  }

  getCaptionTracks(): CaptionTrack[] {
    return [];
  }
  setCaptionTrack() {
    // unsupported
  }
  getAudioTracks(): AudioTrack[] {
    return [];
  }
  setAudioTrack() {
    // unsupported
  }

  destroy() {
    if (this.pulseId !== null) window.clearInterval(this.pulseId);
    window.removeEventListener('message', this.onMessage);
  }
}

/** Generic embed adapter (Embed API Stream, YouTube, or other iframe providers). */
export class GenericEmbedAdapter implements PlayerAdapter {
  readonly providerId: string;
  readonly capabilities: PlayerAdapterCapabilities = {
    captions: false,
    audio: false,
    seek: true,
    duration: false,
  };
  private getIframe: () => HTMLIFrameElement | null;
  private events: PlayerAdapterEvents;
  private isYouTube: boolean;
  private currentTime: number;
  private duration = 0;
  private playing = true;

  constructor(
    providerId: string,
    url: string,
    getIframe: () => HTMLIFrameElement | null,
    events: PlayerAdapterEvents,
    initialTime = 0,
  ) {
    this.providerId = providerId;
    this.isYouTube = /youtube\.com|youtu\.be/i.test(url);
    this.getIframe = getIframe;
    this.events = events;
    this.currentTime = initialTime;
    window.addEventListener('message', this.onMessage);
  }

  private postYouTube(func: string, args: unknown[] = []) {
    try {
      this.getIframe()?.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args }), '*');
    } catch {
      // ignore
    }
  }

  private onMessage = (event: MessageEvent) => {
    try {
      const data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
      if (data?.type === 'PLAYER_EVENT' && data?.data) {
        const { currentTime: ct, duration: dur } = data.data as { currentTime?: number; duration?: number };
        if (typeof dur === 'number' && dur > 0) this.duration = dur;
        if (typeof ct === 'number') {
          this.currentTime = ct;
          this.events.onTimeUpdate?.(this.currentTime, this.duration);
        }
      }
    } catch {
      // ignore
    }
  };

  play() {
    if (this.isYouTube) {
      this.postYouTube('playVideo');
      this.playing = true;
      this.events.onStateChange?.('playing');
      return;
    }
    if (!this.playing) this.togglePlay();
  }

  pause() {
    if (this.isYouTube) {
      this.postYouTube('pauseVideo');
      this.playing = false;
      this.events.onStateChange?.('paused');
      return;
    }
    if (this.playing) this.togglePlay();
  }

  togglePlay() {
    if (this.isYouTube) {
      if (this.playing) this.pause();
      else this.play();
      return;
    }
    dispatchIframeKeyFallback(this.getIframe(), 'toggle');
    this.playing = !this.playing;
    this.events.onStateChange?.(this.playing ? 'playing' : 'paused');
  }

  seek(deltaSeconds: number) {
    if (this.isYouTube) {
      const target = Math.max(0, this.currentTime + deltaSeconds);
      this.postYouTube('seekTo', [target, true]);
      this.currentTime = target;
      this.events.onTimeUpdate?.(this.currentTime, this.duration);
      return;
    }
    dispatchIframeKeyFallback(this.getIframe(), deltaSeconds >= 0 ? 'seekForward' : 'seekBackward');
    this.currentTime = Math.max(0, this.currentTime + deltaSeconds);
    this.events.onTimeUpdate?.(this.currentTime, this.duration);
  }

  seekTo(seconds: number) {
    this.seek(seconds - this.currentTime);
  }

  getCurrentTime() {
    return this.currentTime;
  }

  getDuration() {
    return this.duration;
  }

  getCaptionTracks(): CaptionTrack[] {
    return [];
  }
  setCaptionTrack() {
    // unsupported
  }
  getAudioTracks(): AudioTrack[] {
    return [];
  }
  setAudioTrack() {
    // unsupported
  }

  destroy() {
    window.removeEventListener('message', this.onMessage);
  }
}

export function createEmbedAdapter(
  source: PlaybackSource,
  getIframe: () => HTMLIFrameElement | null,
  events: PlayerAdapterEvents,
  initialTime = 0,
): PlayerAdapter {
  switch (source.providerId) {
    case 'bingeapi':
      return new BingeApiAdapter(getIframe, events, initialTime);
    case 'facilitoplay':
      return new FacilitoPlayAdapter(getIframe, events, initialTime);
    case 'unlimplay':
      return new UnLimPlayAdapter(getIframe, events, initialTime);
    default:
      return new GenericEmbedAdapter(source.providerId ?? 'embed', source.url, getIframe, events, initialTime);
  }
}
