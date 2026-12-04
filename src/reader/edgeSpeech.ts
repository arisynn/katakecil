import EasySpeech from 'easy-speech';
import type { SpeechBoundary, SpeechDriver } from './speech';

export interface EdgeWordBoundary {
  offset: number;
  duration: number;
  text: string;
}

export interface SpeechSegment {
  text: string;
  offset: number;
}

export interface EdgeSpeechDriverOptions {
  localDriver?: SpeechDriver;
  endpoint?: string;
  fetcher?: typeof fetch;
  isOnline?: () => boolean;
  createAudio?: (src: string) => HTMLAudioElement;
}

export const WORD_BOUNDARIES_HEADER = 'X-TTS-Word-Boundaries';
const DEFAULT_PRODUCTION_ENDPOINT = 'https://katakecil.vercel.app/api/tts/edge';
const MAX_SEGMENT_CHARS = 1100;
const MIN_SPLIT_CHARS = 500;
const MAX_AUDIO_CACHE_ENTRIES = 64;
const TICKS_PER_SECOND = 10_000_000;

const DECORATIVE_RUN_RE = /(?:[-–—=_~*✦❖◆■●★☆※§]{2,})|(?:\[(?:\d{1,3}|catatan|fn\s*\d*)\])/gi;

/**
 * Normalizes formatting symbols and invisible characters into equal-length spaces
 * so Edge TTS skips unreadable tokens without shifting character offsets.
 */
export function sanitizeSpeechText(text: string): string {
  const spacesFor = (match: string) => ' '.repeat(match.length);
  return text
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u00AD\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g, ' ')
    .replace(/[\u00A0\u202F]/g, ' ')
    .replace(DECORATIVE_RUN_RE, spacesFor)
    .replace(/[*_`~^#✦❖◆■●★☆]/g, ' ');
}

const normalizeTtsRate = (rate: number): number => {
  const clamped = Number.isFinite(rate) ? Math.min(2, Math.max(0.5, rate)) : 1;
  return Math.round(clamped * 20) / 20;
};

export const EDGE_DEFAULT_VOICES: SpeechSynthesisVoice[] = [
  { voiceURI: 'id-ID-GadisNeural', name: 'Gadis (Edge)', lang: 'id-ID', localService: false, default: true },
  { voiceURI: 'id-ID-ArdiNeural', name: 'Ardi (Edge)', lang: 'id-ID', localService: false, default: false },
  { voiceURI: 'jv-ID-SitiNeural', name: 'Siti (Edge)', lang: 'jv-ID', localService: false, default: false },
  { voiceURI: 'jv-ID-DimasNeural', name: 'Dimas (Edge)', lang: 'jv-ID', localService: false, default: false },
  { voiceURI: 'su-ID-TutiNeural', name: 'Tuti (Edge)', lang: 'su-ID', localService: false, default: false },
  { voiceURI: 'su-ID-JajangNeural', name: 'Jajang (Edge)', lang: 'su-ID', localService: false, default: false },
  { voiceURI: 'ms-MY-YasminNeural', name: 'Yasmin (Edge)', lang: 'ms-MY', localService: false, default: false },
  { voiceURI: 'ms-MY-OsmanNeural', name: 'Osman (Edge)', lang: 'ms-MY', localService: false, default: false },
  { voiceURI: 'en-US-AriaNeural', name: 'Aria (Edge)', lang: 'en-US', localService: false, default: false },
  { voiceURI: 'en-US-JennyNeural', name: 'Jenny (Edge)', lang: 'en-US', localService: false, default: false },
  { voiceURI: 'en-US-GuyNeural', name: 'Guy (Edge)', lang: 'en-US', localService: false, default: false },
  { voiceURI: 'en-US-AvaMultilingualNeural', name: 'AvaMultilingual (Edge)', lang: 'en-US', localService: false, default: false },
  { voiceURI: 'en-US-AndrewMultilingualNeural', name: 'AndrewMultilingual (Edge)', lang: 'en-US', localService: false, default: false },
  { voiceURI: 'en-GB-SoniaNeural', name: 'Sonia (Edge)', lang: 'en-GB', localService: false, default: false },
  { voiceURI: 'en-GB-RyanNeural', name: 'Ryan (Edge)', lang: 'en-GB', localService: false, default: false },
  { voiceURI: 'ja-JP-NanamiNeural', name: 'Nanami (Edge)', lang: 'ja-JP', localService: false, default: false },
  { voiceURI: 'ja-JP-KeitaNeural', name: 'Keita (Edge)', lang: 'ja-JP', localService: false, default: false },
  { voiceURI: 'ko-KR-SunHiNeural', name: 'SunHi (Edge)', lang: 'ko-KR', localService: false, default: false },
  { voiceURI: 'zh-CN-XiaoxiaoNeural', name: 'Xiaoxiao (Edge)', lang: 'zh-CN', localService: false, default: false },
  { voiceURI: 'ar-SA-ZariyahNeural', name: 'Zariyah (Edge)', lang: 'ar-SA', localService: false, default: false },
];

export function resolveEdgeEndpoint(): string {
  if (
    typeof location !== 'undefined' &&
    /^(?:capacitor:\/\/localhost|https:\/\/localhost)$/i.test(location.origin)
  ) {
    return DEFAULT_PRODUCTION_ENDPOINT;
  }
  return '/api/tts/edge';
}

export function splitSpeechSegments(text: string, maxChars = MAX_SEGMENT_CHARS): SpeechSegment[] {
  const segments: SpeechSegment[] = [];
  const pushSlice = (start: number, end: number) => {
    while (start < end && /\s/.test(text[start]!)) start++;
    while (end > start && /\s/.test(text[end - 1]!)) end--;
    if (end <= start) return;
    while (start < end) {
      let cut = Math.min(end, start + maxChars);
      if (cut < end) {
        const space = text.lastIndexOf(' ', cut - 1);
        if (space > start + Math.floor(maxChars * 0.4)) cut = space + 1;
        const code = text.charCodeAt(cut - 1);
        if (code >= 0xd800 && code <= 0xdbff) cut--;
      }
      const slice = text.slice(start, cut).trimEnd();
      if (slice) segments.push({ text: slice, offset: start });
      start = cut;
      while (start < end && /\s/.test(text[start]!)) start++;
    }
  };

  let start = 0;
  const minCut = Math.min(MIN_SPLIT_CHARS, Math.max(40, Math.floor(maxChars * 0.65)));
  for (const match of text.matchAll(/[.!?…]+(?:["'”’)\]]*)(?:\s+|$)/g)) {
    const end = match.index! + match[0].length;
    if (end - start >= minCut || end === text.length) {
      pushSlice(start, end);
      start = end;
    }
  }
  pushSlice(start, text.length);
  return segments;
}

export function parseWordBoundariesHeader(raw: string | null): EdgeWordBoundary[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(decodeURIComponent(raw));
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (b): b is EdgeWordBoundary =>
        !!b &&
        typeof b.offset === 'number' &&
        typeof b.duration === 'number' &&
        typeof b.text === 'string',
    );
  } catch {
    return [];
  }
}

export function mapWordBoundaries(
  segmentText: string,
  segmentOffset: number,
  boundaries: EdgeWordBoundary[],
): Array<{ timeSec: number; charIndex: number; charLength: number }> {
  const mapped: Array<{ timeSec: number; charIndex: number; charLength: number }> = [];
  let searchFrom = 0;
  for (const entry of boundaries) {
    const token = entry.text.trim();
    if (!token) continue;
    const found = segmentText.indexOf(token, searchFrom);
    if (found < 0) continue;
    searchFrom = found + token.length;
    mapped.push({
      timeSec: entry.offset / TICKS_PER_SECOND,
      charIndex: segmentOffset + found,
      charLength: token.length,
    });
  }
  return mapped;
}

interface CachedSynthesis {
  blob: Blob;
  boundaries: EdgeWordBoundary[];
}

export class HybridSpeechDriver implements SpeechDriver {
  private readonly localDriver: SpeechDriver;
  private readonly endpoint: string;
  private readonly fetcher: typeof fetch;
  private readonly isOnline: () => boolean;
  private readonly createAudio: (src: string) => HTMLAudioElement;
  private localVoices: SpeechSynthesisVoice[] = [];
  private edgeVoices: SpeechSynthesisVoice[] = [...EDGE_DEFAULT_VOICES];
  private cache = new Map<string, CachedSynthesis>();
  private inflight = new Map<string, Promise<CachedSynthesis>>();
  private activeAbort: AbortController | null = null;
  private activeAudio: HTMLAudioElement | null = null;
  private activeObjectUrl: string | null = null;
  private boundaryTimers: Array<ReturnType<typeof setTimeout>> = [];
  private cancelled = false;

  constructor(options: EdgeSpeechDriverOptions = {}) {
    this.localDriver = options.localDriver || (EasySpeech as unknown as SpeechDriver);
    this.endpoint = options.endpoint || resolveEdgeEndpoint();
    this.fetcher = options.fetcher || globalThis.fetch.bind(globalThis);
    this.isOnline = options.isOnline || (() => typeof navigator === 'undefined' || navigator.onLine !== false);
    this.createAudio = options.createAudio || ((src: string) => new Audio(src));
  }

  async init(options?: { maxTimeout: number; interval: number }): Promise<unknown> {
    try {
      await this.localDriver.init(options);
      this.localVoices = this.localDriver.voices() || [];
    } catch {
      this.localVoices = [];
    }

    if (this.isOnline()) {
      try {
        const res = await this.fetcher(this.endpoint, {
          method: 'GET',
          cache: 'default',
          signal: AbortSignal.timeout(4000),
        });
        if (res.ok) {
          const data = (await res.json()) as { voices?: SpeechSynthesisVoice[] };
          if (Array.isArray(data.voices) && data.voices.length) {
            this.edgeVoices = data.voices;
          }
        }
      } catch {
        // Keep bundled catalog as fallback if GET catalog fails while online.
      }
    }
    return true;
  }

  voices(): SpeechSynthesisVoice[] {
    const edge = this.isOnline() ? this.edgeVoices : [];
    return [...edge, ...this.localVoices];
  }

  private async fetchSegment(
    text: string,
    voiceURI: string,
    lang: string,
    rate: number,
    signal?: AbortSignal,
  ): Promise<CachedSynthesis> {
    const cleanText = sanitizeSpeechText(text);
    const speakText = cleanText.trim() ? cleanText : text;
    const safeRate = normalizeTtsRate(rate);
    const key = `${voiceURI}|${lang}|${safeRate.toFixed(2)}|${speakText}`;
    const cached = this.cache.get(key);
    if (cached) {
      this.cache.delete(key);
      this.cache.set(key, cached);
      return cached;
    }

    const pending = this.inflight.get(key);
    if (pending) return pending;

    const task = (async () => {
      const response = await this.fetcher(this.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input: speakText, voice: voiceURI, lang, rate: safeRate }),
        signal,
      });
      if (!response.ok) {
        const err = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(err?.error || `Edge TTS failed (${response.status})`);
      }
      const boundaries = parseWordBoundariesHeader(response.headers.get(WORD_BOUNDARIES_HEADER));
      const buffer = await response.arrayBuffer();
      const entry = { blob: new Blob([buffer], { type: 'audio/mpeg' }), boundaries };
      this.cache.set(key, entry);
      if (this.cache.size > MAX_AUDIO_CACHE_ENTRIES) {
        const oldest = this.cache.keys().next().value;
        if (oldest !== undefined) this.cache.delete(oldest);
      }
      return entry;
    })();

    this.inflight.set(key, task);
    try {
      return await task;
    } finally {
      this.inflight.delete(key);
    }
  }

  private clearActiveAudio(resetElement = true) {
    for (const timer of this.boundaryTimers) clearTimeout(timer);
    this.boundaryTimers = [];
    if (this.activeAudio) {
      try {
        this.activeAudio.pause();
        if (resetElement) {
          this.activeAudio.removeAttribute('src');
          this.activeAudio.load();
        }
      } catch {
        // Ignore cleanup errors.
      }
      this.activeAudio = null;
    }
    if (this.activeObjectUrl) {
      URL.revokeObjectURL(this.activeObjectUrl);
      this.activeObjectUrl = null;
    }
  }

  private async playSegmentAudio(
    entry: CachedSynthesis,
    mappedBoundaries: Array<{ timeSec: number; charIndex: number; charLength: number }>,
    onStart: () => void,
    onBoundary: (event: SpeechBoundary) => void,
  ): Promise<void> {
    if (this.cancelled) return;
    const url = URL.createObjectURL(entry.blob);
    this.activeObjectUrl = url;
    const audio = this.createAudio(url);
    this.activeAudio = audio;
    audio.playbackRate = 1;

    await new Promise<void>((resolve, reject) => {
      let done = false;
      let started = false;
      const cleanup = (resetElement: boolean) => {
        audio.removeEventListener('playing', handleStart);
        audio.removeEventListener('ended', handleEnded);
        audio.removeEventListener('error', handleError);
        this.clearActiveAudio(resetElement);
      };
      const finishOk = (resetElement = false) => {
        if (done) return;
        done = true;
        cleanup(resetElement);
        resolve();
      };
      const finishErr = (err: Error) => {
        if (done) return;
        done = true;
        cleanup(true);
        reject(err);
      };
      const handleStart = () => {
        if (started || done || this.cancelled) return;
        started = true;
        onStart();
        for (const item of mappedBoundaries) {
          const delayMs = Math.max(0, item.timeSec * 1000);
          const timer = setTimeout(() => {
            if (!done && !this.cancelled) {
              onBoundary({ name: 'word', charIndex: item.charIndex, charLength: item.charLength });
            }
          }, delayMs);
          this.boundaryTimers.push(timer);
        }
      };
      const handleEnded = () => finishOk(false);
      const handleError = () => finishErr(new Error('Audio playback failed.'));

      audio.addEventListener('playing', handleStart, { once: true });
      audio.addEventListener('ended', handleEnded, { once: true });
      audio.addEventListener('error', handleError, { once: true });

      const playResult = audio.play();
      if (playResult && typeof playResult.then === 'function') {
        playResult.then(() => {
          if (!started && !done && !this.cancelled) handleStart();
        }, (err: unknown) => {
          if (this.cancelled) finishOk();
          else finishErr(err instanceof Error ? err : new Error('Audio playback blocked.'));
        });
      }
    });
  }

  async speak(options: Parameters<SpeechDriver['speak']>[0]): Promise<unknown> {
    this.cancel();
    this.cancelled = false;
    const voice = options.voice;

    if (!voice || voice.localService) {
      return this.localDriver.speak(options);
    }

    if (!this.isOnline()) {
      const langPrefix = voice.lang.toLowerCase().split('-')[0] || '';
      const fallback = this.localVoices.find((v) =>
        v.lang.toLowerCase().startsWith(langPrefix),
      );
      if (fallback) return this.localDriver.speak({ ...options, voice: fallback });
      throw new Error('Offline: Edge TTS requires an internet connection.');
    }

    const segments = splitSpeechSegments(options.text);
    if (!segments.length) return;

    const controller = new AbortController();
    this.activeAbort = controller;
    let notifiedStart = false;

    try {
      let nextFetch = this.fetchSegment(
        segments[0]!.text,
        voice.voiceURI,
        voice.lang,
        options.rate,
        controller.signal,
      );

      for (let i = 0; i < segments.length; i++) {
        if (this.cancelled) return;
        const segment = segments[i]!;
        let synthesized: CachedSynthesis;
        try {
          synthesized = await nextFetch;
        } catch (err) {
          if (this.cancelled || controller.signal.aborted) return;
          // If the very first segment fails (network blocked/offline), fall back
          // to a local device voice when one exists for the language.
          if (i === 0) {
            const langPrefix = voice.lang.toLowerCase().split('-')[0] || '';
            const fallback = this.localVoices.find((v) =>
              v.lang.toLowerCase().startsWith(langPrefix),
            );
            if (fallback) {
              return this.localDriver.speak({ ...options, voice: fallback });
            }
          }
          throw err;
        }

        if (this.cancelled) return;
        if (i + 1 < segments.length) {
          const upcoming = segments[i + 1]!;
          nextFetch = this.fetchSegment(
            upcoming.text,
            voice.voiceURI,
            voice.lang,
            options.rate,
            controller.signal,
          );
          void nextFetch.catch(() => {});
        }

        const mapped = mapWordBoundaries(segment.text, segment.offset, synthesized.boundaries);
        await this.playSegmentAudio(
          synthesized,
          mapped,
          () => {
            if (!notifiedStart) {
              notifiedStart = true;
              options.start();
            }
          },
          options.boundary,
        );
      }
    } finally {
      if (this.activeAbort === controller) this.activeAbort = null;
    }
  }

  pause(): void {
    this.cancel();
    this.localDriver.pause();
  }

  resume(): void {
    this.localDriver.resume();
  }

  cancel(): void {
    this.cancelled = true;
    this.activeAbort?.abort();
    this.activeAbort = null;
    this.clearActiveAudio();
    this.localDriver.cancel();
  }
}

export function createHybridSpeechDriver(localDriver?: SpeechDriver): SpeechDriver {
  return new HybridSpeechDriver({ localDriver });
}
