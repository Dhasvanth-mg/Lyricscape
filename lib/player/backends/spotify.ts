// SpotifyBackend: controls and *follows* real Spotify playback through official APIs.
//  - Controls play/pause/seek/volume on whichever Spotify Connect device is active
//    (your phone, desktop app, speaker, or this tab's "whohasaux" Web Playback device).
//  - Follows what is playing anywhere, so lyrics can run alongside any Spotify song.
//  - Never touches audio data. Position comes from API/SDK state + a PlaybackClock.

import type { Track } from '../../types';
import { PlaybackClock } from '../clock';
import { TelemetryAgeEstimator, telemetryAgeMs } from '../telemetry';
import { syncDiag } from '../syncDiag';
import {
  SpotifyApiError,
  getDevices,
  getPlaybackState,
  mapTrack,
  pausePlayback,
  playTrackUri,
  rateLimitedUntil,
  resumePlayback,
  seekPlayback,
  setPlaybackVolume,
  transferPlayback,
  type ApiTrack,
  type SpotifyDevice,
} from '../../spotify/api';
import { SpotifySdk, type SdkState, type SdkStatus } from '../../spotify/sdk';
import type { BackendEvents, BackendErrorKind, LoadOptions, PlaybackBackend } from '../backend';

const kindMap = (k: SpotifyApiError['kind']): BackendErrorKind =>
  k === 'auth' ? 'auth' : k === 'premium' ? 'premium' : k === 'no-device' ? 'device' : k === 'rate-limit' ? 'rate' : k === 'network' ? 'network' : 'generic';

const FOREGROUND_POLL_MS = 250;

export class SpotifyBackend implements PlaybackBackend {
  readonly kind = 'spotify' as const;
  readonly clock = new PlaybackClock();
  private readonly telemetry = new TelemetryAgeEstimator();
  /** Commands (seek/play/pause/start) sent but not yet confirmed by Spotify. Telemetry read meanwhile is pre-command. */
  private commandsInFlight = 0;
  private intent = 0;
  private commandTail: Promise<void> = Promise.resolve();

  private async command(fn: () => Promise<unknown>, intent = this.intent): Promise<boolean> {
    const previous = this.commandTail;
    let release!: () => void;
    this.commandTail = new Promise<void>(resolve => { release = resolve; });
    await previous;
    if (this.disposed || intent !== this.intent) { release(); return false; }
    this.commandsInFlight++;
    try {
      await fn();
      return !this.disposed && intent === this.intent;
    } finally {
      this.commandsInFlight--;
      this.clock.bump(); // anything requested before Spotify confirmed the command may describe the old state
      release();
    }
  }
  readonly sdk: SpotifySdk;
  private ev: BackendEvents | null = null;
  private expectedId: string | null = null;
  private context: string[] | undefined;
  private pendingTrack: Track | null = null;
  private awaitingTrack = false;
  private supersededIds = new Set<string>();
  private durationMs = 0;
  private playing = false;
  private lastPos = 0;
  private lastPlayingAt = 0;
  private loadedAt = 0;
  private activeDeviceId: string | undefined;
  private browserSelected = false;
  private positionSource: 'sdk' | 'api' | 'waiting' = 'waiting';
  private volume = 0.85;
  private muted = false;
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private endTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  private failures = 0;
  private polling = false;
  private lastDeviceCheckAt = -Infinity;
  private missingLocal = false;
  private sdkListeners = new Set<(s: SdkStatus, detail?: string) => void>();

  constructor() {
    this.sdk = new SpotifySdk({
      state: (s) => this.onSdkState(s),
      status: (s, d) => this.sdkListeners.forEach((l) => l(s, d)),
      autoplayFailed: () => this.ev?.error('Browser blocked autoplay. Press play.', 'autoplay'),
      commandError: (message) => this.ev?.error(message, 'generic'),
    });
  }

  onSdkStatus(cb: (s: SdkStatus, detail?: string) => void) {
    this.sdkListeners.add(cb);
    return () => this.sdkListeners.delete(cb);
  }

  attach(events: BackendEvents) {
    this.ev = events;
  }

  /** Begin following playback (call after connecting). Also spins up the in-browser device. */
  start(opts: { webPlayer: boolean } = { webPlayer: true }) {
    this.disposed = false;
    if (opts.webPlayer) void this.sdk.start();
    this.schedulePoll(50);
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.onVisibility);
  }

  private onVisibility = () => {
    if (document.visibilityState === 'visible') this.schedulePoll(100);
  };

  // ---- state ingestion ------------------------------------------------------------------
  private emit(buffering = false) {
    this.ev?.state({ playing: this.playing, buffering, positionMs: this.clock.position(), durationMs: this.durationMs, positionSource: this.positionSource, spotifyOutput: this.browserSelected ? 'browser' : 'active' });
  }

  private apply(opts: {
    id: string | null;
    track: ApiTrack | null;
    positionMs: number;
    playing: boolean;
    durationMs: number;
    fromSdk: boolean;
    pushed?: boolean;
    /** local clock time (performance.now base) at which positionMs was true */
    validAt?: number;
    /** the clock epoch when this report was requested; a mismatch means a seek/pause/load happened since */
    epoch?: number;
  }) {
    const { id, track, positionMs, playing, durationMs } = opts;
    // The report describes a moment before the latest command: applying it would drag the clock (and the play/pause
    // state) back to the past. Drop it and look again shortly.
    if ((opts.epoch !== undefined && opts.epoch !== this.clock.epoch) || (!opts.fromSdk && this.commandsInFlight > 0)) {
      this.schedulePoll(400);
      return;
    }
    const now = Date.now();
    const wasPlaying = this.playing;
    const prevPos = this.lastPos;
    const prevDur = this.durationMs;

    // external change (user used another app/device) -> adopt as the current track
    if (id && id !== this.expectedId) {
      const justLoaded = now - this.loadedAt < 3500 && this.awaitingTrack && this.supersededIds.has(id);
      if (!justLoaded) {
        this.intent++;
        this.expectedId = id;
        this.pendingTrack = null;
        this.awaitingTrack = false;
        this.supersededIds.clear();
        const mapped = track ? mapTrack(track) : null;
        this.clock.reset(positionMs, playing);
        this.durationMs = durationMs;
        this.playing = playing;
        this.positionSource = opts.fromSdk ? 'sdk' : 'api';
        this.lastPos = positionMs;
        this.ev?.external?.(mapped);
        this.emit();
        this.scheduleEndCheck();
        return;
      }
      return;
    }

    // ended: stopped at ~0 right after having been near the end of the same track
    const nearEnd = prevDur > 0 && prevPos >= prevDur - 6000;
    if (!playing && positionMs < 800 && wasPlaying && nearEnd && id === this.expectedId) {
      this.playing = false;
      this.clock.reset(0, false);
      this.lastPos = 0;
      this.ev?.ended();
      return;
    }

    const result = this.clock.observe({ positionMs, playing, validAt: opts.validAt, epoch: opts.epoch, pushed: opts.fromSdk && opts.pushed !== false });
    if (result === 'stale') return;
    this.positionSource = opts.fromSdk ? 'sdk' : 'api';
    // A restored session may have queued this same song without starting it. Live telemetry confirms it is already loaded.
    if (id === this.expectedId) { this.pendingTrack = null; this.awaitingTrack = false; this.supersededIds.clear(); }
    this.durationMs = durationMs || this.durationMs;
    this.playing = playing;
    this.lastPos = positionMs;
    if (playing) this.lastPlayingAt = now;
    this.emit();
    this.scheduleEndCheck();
  }

  private onSdkState(s: SdkState | null, pushed = true) {
    if (this.disposed || this.commandsInFlight > 0) return;
    if (!s) { if (!this.browserSelected) this.lastDeviceCheckAt = -Infinity; this.schedulePoll(100); return; }
    if (!this.browserSelected && this.activeDeviceId && this.activeDeviceId !== this.sdk.deviceId) return;
    const cur = s.track_window.current_track;
    if (!cur?.id) return;
    const endedByPrev = s.paused && s.position === 0 && s.track_window.previous_tracks.some((t) => t.id === cur.id);
    if (endedByPrev && cur.id === this.expectedId) {
      this.playing = false;
      this.clock.reset(0, false);
      this.ev?.ended();
      return;
    }
    this.activeDeviceId = this.sdk.deviceId ?? this.activeDeviceId;
    if (syncDiag.enabled()) syncDiag.sdk({ wall: Date.now(), positionMs: s.position, paused: s.paused, sdkTimestamp: (s as unknown as { timestamp?: number }).timestamp, clockPositionMs: this.clock.position() });
    this.apply({
      id: cur.id,
      track: { id: cur.id, name: cur.name, duration_ms: cur.duration_ms, artists: cur.artists, album: { name: cur.album.name, images: cur.album.images } },
      positionMs: s.position,
      playing: !s.paused,
      durationMs: s.duration || cur.duration_ms,
      fromSdk: true,
      pushed,
    });
  }

  private schedulePoll(ms: number) {
    if (this.disposed) return;
    if (this.pollTimer) clearTimeout(this.pollTimer);
    this.pollTimer = setTimeout(() => void this.poll(), ms);
  }

  private scheduleEndCheck() {
    if (this.endTimer) clearTimeout(this.endTimer);
    if (!this.playing || !this.durationMs) return;
    const remaining = this.durationMs - this.clock.position();
    if (remaining > 0 && remaining < 120_000) this.endTimer = setTimeout(() => void this.poll(), remaining + 500);
  }

  private async readBrowserPosition(epoch: number, hidden: boolean) {
    const local = await this.sdk.getState();
    if (this.disposed || epoch !== this.clock.epoch || this.commandsInFlight > 0) return this.schedulePoll(400);
    const firstMissing = !local && !this.missingLocal;
    if (local) {
      this.missingLocal = false;
      this.onSdkState(local, false);
    } else {
      if (!this.browserSelected) this.activeDeviceId = undefined;
      if (firstMissing && !this.browserSelected) this.lastDeviceCheckAt = -Infinity;
      this.missingLocal = true;
      if (this.playing || this.positionSource !== 'waiting') {
        this.playing = false;
        this.positionSource = 'waiting';
        this.clock.setPlaying(false);
        this.emit();
      }
    }
    this.schedulePoll(local ? (hidden ? 2000 : FOREGROUND_POLL_MS) : firstMissing && !this.browserSelected ? 100 : hidden ? 5000 : FOREGROUND_POLL_MS);
  }

  private async poll() {
    if (this.disposed || this.polling) return;
    this.polling = true;
    try { await this.pollOnce(); }
    finally { this.polling = false; }
  }

  private async pollOnce() {
    if (this.disposed) return;
    const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
    let next = hidden ? 5000 : FOREGROUND_POLL_MS;
    try {
      const epoch = this.clock.epoch;
      const browser = this.browserSelected || (this.sdk.deviceId && this.activeDeviceId === this.sdk.deviceId);
      // The browser SDK reports its own position, without a server timestamp or PC clock skew.
      // Periodically check the active device too: a paused SDK snapshot can survive a transfer to a phone.
      if (browser && (performance.now() - this.lastDeviceCheckAt < (hidden ? 5000 : FOREGROUND_POLL_MS) || rateLimitedUntil() > Date.now())) {
        await this.readBrowserPosition(epoch, hidden);
        return;
      }
      const t0 = performance.now();
      this.lastDeviceCheckAt = t0;
      const st = await getPlaybackState();
      const t1 = performance.now();
      if (this.disposed || epoch !== this.clock.epoch || this.commandsInFlight > 0) return this.schedulePoll(400);
      this.failures = 0;
      if (!st || !st.item) {
        if (browser) { await this.readBrowserPosition(epoch, hidden); return; }
        // nothing playing anywhere
        if (this.playing) {
          this.playing = false;
          this.clock.setPlaying(false);
          this.emit();
        }
      } else if (st.currently_playing_type && st.currently_playing_type !== 'track') {
        this.ev?.external?.(null);
      } else {
        this.activeDeviceId = st.device?.id ?? this.activeDeviceId;
        // Browser playback can also be selected in Spotify or survive a reload in follow mode.
        // Do not alternate its local position with an API report aged against the PC's clock.
        if (this.sdk.deviceId && this.activeDeviceId === this.sdk.deviceId) {
          await this.readBrowserPosition(epoch, hidden);
          return;
        }
        if (st.device?.id && st.device.id !== this.sdk.deviceId) this.browserSelected = false;
        // how long before receipt was progress_ms true? The formula real use was calibrated against (lib/player/telemetry.ts).
        const wall = Date.now();
        const age = telemetryAgeMs(st.timestamp, wall);
        if (syncDiag.enabled()) {
          syncDiag.poll({ wall, perf: t1, rttMs: t1 - t0, timestamp: st.timestamp, progressMs: st.progress_ms ?? 0, playing: st.is_playing, trackId: st.item.id ?? "", appliedAgeMs: st.is_playing ? age : 0, shadowAgeMs: this.telemetry.ageAtReceipt(st.timestamp, wall, t1 - t0), positionBeforeMs: this.clock.position(), epoch, commandsInFlight: this.commandsInFlight });
        }
        this.apply({
          id: st.item.id,
          track: st.item,
          positionMs: st.progress_ms ?? 0,
          playing: st.is_playing,
          durationMs: st.item.duration_ms,
          fromSdk: false,
          validAt: t1 - (st.is_playing ? age : 0),
          epoch,
        });
        if (syncDiag.enabled()) syncDiag.patchLast(this.clock.position());
      }
    } catch (e) {
      this.failures++;
      if (e instanceof SpotifyApiError) {
        if (e.kind === 'rate-limit') next = Math.max(next, (e.retryAfterMs ?? 5000) + 500);
        else if (e.kind === 'auth') {
          this.ev?.error(e.message, 'auth');
          return; // stop polling until reconnect
        } else if (this.failures === 1 || this.failures % 5 === 0) this.ev?.error(e.message, kindMap(e.kind));
      }
      next = Math.min(30_000, next * Math.min(4, this.failures));
    }
    this.schedulePoll(Math.max(next, rateLimitedUntil() - Date.now() + 200));
  }

  // ---- commands --------------------------------------------------------------------------
  async selectBrowser(volume = this.volume, muted = this.muted) {
    const intent = ++this.intent;
    // Invoke activation before awaiting network work, while still in the click's event path.
    const activation = this.sdk.activate();
    const id = this.sdk.deviceId ?? await this.sdk.start();
    await activation;
    if (!id) throw new SpotifyApiError('Browser player unavailable. Check Premium and reconnect Spotify in Settings.', 'no-device', 404);
    this.clock.bump();
    if (!await this.command(() => transferPlayback(id, this.playing), intent)) return;
    this.browserSelected = true;
    this.activeDeviceId = id;
    this.lastDeviceCheckAt = performance.now();
    this.setVolume(volume, muted);
    this.schedulePoll(100);
  }

  followActiveDevice() {
    this.intent++;
    this.browserSelected = false;
    this.activeDeviceId = undefined;
    this.lastDeviceCheckAt = -Infinity;
    this.clock.bump();
    this.schedulePoll(100);
  }

  private async pickDevice(intent: number): Promise<string | undefined> {
    if (this.browserSelected) {
      const id = this.sdk.deviceId ?? await this.sdk.start();
      if (intent !== this.intent) return undefined;
      if (!id) throw new SpotifyApiError('The browser player is offline. Reconnect in Settings.', 'no-device', 404);
      return id;
    }
    const devices: SpotifyDevice[] = await getDevices();
    if (intent !== this.intent) return undefined;
    const active = devices.find((d) => d.is_active && d.id && !d.is_restricted);
    if (active?.id) return active.id;
    const sdkId = this.sdk.deviceId ?? (await this.sdk.start());
    if (intent !== this.intent) return undefined;
    if (sdkId) {
      await this.sdk.activate();
      if (intent !== this.intent) return undefined;
      if (!await this.command(() => transferPlayback(sdkId, false), intent)) return undefined;
      return sdkId;
    }
    const first = devices.find((d) => d.id && !d.is_restricted);
    if (first?.id) return first.id;
    throw new SpotifyApiError('No Spotify device available. Open Spotify on your phone/desktop, or use Premium for the in-browser player.', 'no-device', 404);
  }

  async load(track: Track, opts: LoadOptions) {
    if (!track.providerTrackId) return;
    const intent = ++this.intent;
    if (this.expectedId && this.expectedId !== track.providerTrackId) this.supersededIds.add(this.expectedId);
    if (this.supersededIds.size > 20) this.supersededIds.delete(this.supersededIds.values().next().value!);
    this.expectedId = track.providerTrackId;
    this.awaitingTrack = true;
    this.context = opts.spotifyContext;
    this.durationMs = track.durationMs;
    this.loadedAt = Date.now();
    this.clock.reset(opts.startMs ?? 0, false);
    this.playing = false;
    this.pendingTrack = null;
    if (!opts.autoplay) {
      // Spotify cannot "cue" a track without starting it: remember it and start on play().
      this.pendingTrack = track;
      this.emit();
      return;
    }
    await this.startTrack(track, opts.startMs ?? 0, intent);
  }

  private async startTrack(track: Track, startMs: number, intent: number) {
    const context = this.context;
    try {
      await this.sdk.activate();
      if (intent !== this.intent || this.disposed) return;
      const device = await this.pickDevice(intent);
      if (intent !== this.intent || this.disposed) return;
      if (!await this.command(() => playTrackUri(track.providerTrackId!, device, startMs, context), intent)) return;
      this.pendingTrack = null;
      this.activeDeviceId = device;
      this.setVolume(this.volume, this.muted);
      this.loadedAt = Date.now();
      this.playing = true;
      this.clock.reset(startMs, true);
      this.emit(true);
      this.schedulePoll(FOREGROUND_POLL_MS);
    } catch (e) {
      if (intent === this.intent && !this.disposed) this.fail(e);
    }
  }

  private fail(e: unknown) {
    if (e instanceof SpotifyApiError) this.ev?.error(e.message, kindMap(e.kind));
    else this.ev?.error((e as Error).message || 'Spotify command failed', 'generic' as never);
  }

  async play() {
    const intent = ++this.intent;
    try {
      if (this.pendingTrack) return this.startTrack(this.pendingTrack, this.clock.position(), intent);
      await this.sdk.activate();
      if (!await this.command(() => resumePlayback(this.activeDeviceId), intent)) return;
      this.playing = true;
      this.clock.setPlaying(true);
      this.emit();
      this.schedulePoll(FOREGROUND_POLL_MS);
    } catch (e) {
      if (intent === this.intent && !this.disposed) this.fail(e);
    }
  }

  async pause() {
    const intent = ++this.intent;
    try {
      if (!await this.command(() => pausePlayback(this.activeDeviceId), intent)) return;
      this.playing = false;
      this.clock.setPlaying(false);
      this.emit();
      this.schedulePoll(FOREGROUND_POLL_MS);
    } catch (e) {
      if (intent === this.intent && !this.disposed) this.fail(e);
    }
  }

  async seek(positionMs: number) {
    const intent = ++this.intent;
    this.clock.reset(positionMs, this.playing);
    this.lastPos = positionMs;
    this.emit();
    if (this.pendingTrack) return;
    try {
      if (!await this.command(() => seekPlayback(positionMs, this.activeDeviceId), intent)) return;
      this.schedulePoll(FOREGROUND_POLL_MS);
    } catch (e) {
      if (intent === this.intent && !this.disposed) this.fail(e);
    }
  }

  setVolume(volume: number, muted: boolean) {
    this.volume = volume;
    this.muted = muted;
    const v = muted ? 0 : volume;
    if (this.browserSelected || this.activeDeviceId === this.sdk.deviceId) this.sdk.setVolume(v);
    else if (this.activeDeviceId) {
      void setPlaybackVolume(v * 100, this.activeDeviceId).catch((e) => this.fail(e));
    }
  }

  positionMs() {
    return this.clock.position();
  }

  /** true when the sound comes out of this browser tab (the in-browser Spotify player), not a phone or the desktop app */
  playsHere() {
    return this.browserSelected || (!!this.sdk.deviceId && this.activeDeviceId === this.sdk.deviceId);
  }

  stop() {
    this.intent++;
    this.clock.bump();
    this.disposed = true;
    if (this.pollTimer) clearTimeout(this.pollTimer);
    if (this.endTimer) clearTimeout(this.endTimer);
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onVisibility);
  }

  dispose() {
    this.stop();
    this.sdk.dispose();
  }
}
