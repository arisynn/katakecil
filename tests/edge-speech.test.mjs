import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEdgeSSML,
  handleEdgeTTSRequest,
  resetRateLimitForTest,
  WORD_BOUNDARIES_HEADER,
} from '../api/tts/edge.ts';
import {
  EDGE_DEFAULT_VOICES,
  HybridSpeechDriver,
  mapWordBoundaries,
  sanitizeSpeechText,
  splitSpeechSegments,
} from '../dist/advanced-reader.js';

test('buildEdgeSSML formats prosody percentages and escapes XML entities safely', () => {
  const ssml = buildEdgeSSML('id-ID', 'Aku & Kamu <1>', 'id-ID-GadisNeural', 1.25);
  assert.match(ssml, /Aku &amp; Kamu &lt;1&gt;/);
  assert.match(ssml, /rate="\+25%"/);
  assert.match(buildEdgeSSML('id-ID', 'Pelan', 'id-ID-GadisNeural', 0.8), /rate="-20%"/);
});

test('handleEdgeTTSRequest validates country blocks, origins, voice allowlist, and returns MP3 + boundaries', async () => {
  resetRateLimitForTest();

  const blockedCountry = await handleEdgeTTSRequest(
    new Request('https://katakecil.vercel.app/api/tts/edge', {
      method: 'POST',
      headers: {
        origin: 'https://katakecil.vercel.app',
        'x-vercel-ip-country': 'KR',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ input: 'Halo', voice: 'id-ID-GadisNeural', lang: 'id-ID' }),
    }),
  );
  assert.equal(blockedCountry.status, 403);

  const badOrigin = await handleEdgeTTSRequest(
    new Request('https://katakecil.vercel.app/api/tts/edge', {
      method: 'POST',
      headers: { origin: 'https://evil.example', 'content-type': 'application/json' },
      body: JSON.stringify({ input: 'Halo', voice: 'id-ID-GadisNeural', lang: 'id-ID' }),
    }),
  );
  assert.equal(badOrigin.status, 403);

  const badVoice = await handleEdgeTTSRequest(
    new Request('https://katakecil.vercel.app/api/tts/edge', {
      method: 'POST',
      headers: { origin: 'https://katakecil.vercel.app', 'content-type': 'application/json' },
      body: JSON.stringify({ input: 'Halo', voice: 'invalid-voice', lang: 'id-ID' }),
    }),
  );
  assert.equal(badVoice.status, 400);

  const ok = await handleEdgeTTSRequest(
    new Request('https://katakecil.vercel.app/api/tts/edge', {
      method: 'POST',
      headers: { origin: 'https://katakecil.vercel.app', 'content-type': 'application/json' },
      body: JSON.stringify({ input: 'Selamat pagi.', voice: 'id-ID-GadisNeural', lang: 'id-ID', rate: 1 }),
    }),
    async () => ({
      audio: new Uint8Array([10, 20, 30]),
      boundaries: [{ offset: 5_000_000, duration: 1_000_000, text: 'Selamat' }],
    }),
  );
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('content-type'), 'audio/mpeg');
  assert.match(decodeURIComponent(ok.headers.get(WORD_BOUNDARIES_HEADER) || ''), /Selamat/);
  assert.deepEqual(new Uint8Array(await ok.arrayBuffer()), new Uint8Array([10, 20, 30]));
});

test('splitSpeechSegments and mapWordBoundaries preserve paragraph offsets', () => {
  const paragraph = 'Kalimat pertama cukup panjang untuk dipisahkan dengan rapi oleh pemecah kalimat. Kalimat kedua menyusul setelahnya.';
  const segments = splitSpeechSegments(paragraph, 85);
  assert.equal(segments.length, 2);
  assert.equal(paragraph.slice(segments[1].offset, segments[1].offset + segments[1].text.length), segments[1].text);

  const mapped = mapWordBoundaries(segments[1].text, segments[1].offset, [
    { offset: 2_000_000, duration: 500_000, text: 'kedua' },
  ]);
  assert.equal(mapped.length, 1);
  assert.equal(paragraph.slice(mapped[0].charIndex, mapped[0].charIndex + mapped[0].charLength), 'kedua');

  const raw = 'Bab *satu* — *** [1]\u200Blanjut';
  const cleaned = sanitizeSpeechText(raw);
  assert.equal(cleaned.length, raw.length);
  assert.equal(cleaned.includes('*'), false);
  assert.equal(cleaned.includes('[1]'), false);
  assert.equal(cleaned.indexOf('lanjut'), raw.indexOf('lanjut'));
});

test('HybridSpeechDriver streams Edge audio, caches segments, and falls back to local driver offline', async () => {
  const localCalls = [];
  const localDriver = {
    init: async () => true,
    voices: () => [{ voiceURI: 'local-id', name: 'Local ID', lang: 'id-ID', localService: true, default: false }],
    speak: async (opts) => {
      localCalls.push(opts.text);
      opts.start();
    },
    pause() {},
    resume() {},
    cancel() {},
  };

  let online = true;
  let fetchCount = 0;
  const requestedRates = [];
  const fakeAudioEvents = [];
  const driver = new HybridSpeechDriver({
    localDriver,
    endpoint: 'https://katakecil.vercel.app/api/tts/edge',
    isOnline: () => online,
    fetcher: async (_url, init) => {
      if (init?.method === 'GET') {
        return Response.json({ voices: EDGE_DEFAULT_VOICES });
      }
      fetchCount++;
      const payload = JSON.parse(String(init?.body || '{}'));
      requestedRates.push(payload.rate);
      return new Response(new Uint8Array([1, 2, 3]).buffer, {
        status: 200,
        headers: {
          'content-type': 'audio/mpeg',
          [WORD_BOUNDARIES_HEADER]: encodeURIComponent(
            JSON.stringify([{ offset: 0, duration: 1_000_000, text: 'Halo' }]),
          ),
        },
      });
    },
    createAudio: () => {
      const listeners = new Map();
      return {
        playbackRate: 1,
        addEventListener(name, fn) {
          listeners.set(name, fn);
        },
        removeEventListener(name) {
          listeners.delete(name);
        },
        removeAttribute() {},
        load() {},
        pause() {},
        async play() {
          fakeAudioEvents.push('play');
          listeners.get('playing')?.();
          setTimeout(() => listeners.get('ended')?.(), 5);
        },
      };
    },
  });

  await driver.init();
  const edgeVoice = driver.voices().find((v) => v.voiceURI === 'id-ID-GadisNeural');
  assert.ok(edgeVoice);

  let started = 0;
  const boundaries = [];
  await driver.speak({
    text: 'Halo dunia.',
    voice: edgeVoice,
    rate: 1.2,
    start: () => started++,
    boundary: (b) => boundaries.push(b),
  });
  await driver.speak({
    text: 'Halo dunia.',
    voice: edgeVoice,
    rate: 1.2,
    start: () => started++,
    boundary: () => {},
  });
  await driver.speak({
    text: 'Halo dunia.',
    voice: edgeVoice,
    rate: 1.5,
    start: () => started++,
    boundary: () => {},
  });
  assert.equal(fetchCount, 2);
  assert.deepEqual(requestedRates, [1.2, 1.5]);
  assert.equal(started, 3);
  assert.equal(fakeAudioEvents.length, 3);
  assert.equal(boundaries[0]?.charIndex, 0);

  online = false;
  await driver.speak({
    text: 'Mode offline.',
    voice: edgeVoice,
    rate: 1,
    start: () => {},
    boundary: () => {},
  });
  assert.deepEqual(localCalls, ['Mode offline.']);
});
