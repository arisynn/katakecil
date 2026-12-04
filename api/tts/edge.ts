import { createHash, randomBytes } from 'node:crypto';

const EDGE_SPEECH_URL = 'wss://api.msedgeservices.com/tts/cognitiveservices/websocket/v1';
const EDGE_API_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
const CHROMIUM_FULL_VERSION = '143.0.3650.75';
const CHROMIUM_MAJOR_VERSION = CHROMIUM_FULL_VERSION.split('.')[0];
const WIN_EPOCH_OFFSET = 11644473600;
const S_TO_NS = 1000000000;
const GEC_PREFIX_WORDS = [
  0x79706f43, 0x68676972, 0x43282074, 0x694d2029, 0x736f7263, 0x2074666f, 0x70726f43, 0x7461726f,
  0x2e6e6f69, 0x6c6c4120, 0x67697220, 0x20737468, 0x65736572, 0x64657672, 0x0000002e,
];
const GEC_PREFIX_LENGTH = 57;
const MAX_INPUT_CHARS = 1500;
const WS_TIMEOUT_MS = 20_000;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 120;
const MAX_TRACKED_IPS = 2000;

export const WORD_BOUNDARIES_HEADER = 'X-TTS-Word-Boundaries';

export interface EdgeVoiceDescriptor {
  voiceURI: string;
  name: string;
  lang: string;
  localService: false;
  default: boolean;
}

export interface EdgeWordBoundary {
  offset: number;
  duration: number;
  text: string;
}

export const EDGE_TTS_VOICES: Record<string, string[]> = {
  'id-ID': ['id-ID-GadisNeural', 'id-ID-ArdiNeural'],
  'jv-ID': ['jv-ID-SitiNeural', 'jv-ID-DimasNeural'],
  'su-ID': ['su-ID-TutiNeural', 'su-ID-JajangNeural'],
  'ms-MY': ['ms-MY-YasminNeural', 'ms-MY-OsmanNeural'],
  'en-US': [
    'en-US-AriaNeural',
    'en-US-JennyNeural',
    'en-US-GuyNeural',
    'en-US-AvaMultilingualNeural',
    'en-US-AndrewMultilingualNeural',
    'en-US-EmmaMultilingualNeural',
    'en-US-BrianMultilingualNeural',
  ],
  'en-GB': ['en-GB-SoniaNeural', 'en-GB-RyanNeural', 'en-GB-LibbyNeural'],
  'ar-SA': ['ar-SA-ZariyahNeural', 'ar-SA-HamedNeural'],
  'de-DE': ['de-DE-KatjaNeural', 'de-DE-ConradNeural', 'de-DE-SeraphinaMultilingualNeural'],
  'es-ES': ['es-ES-ElviraNeural', 'es-ES-AlvaroNeural'],
  'fr-FR': ['fr-FR-DeniseNeural', 'fr-FR-HenriNeural', 'fr-FR-VivienneMultilingualNeural'],
  'ja-JP': ['ja-JP-NanamiNeural', 'ja-JP-KeitaNeural'],
  'ko-KR': ['ko-KR-SunHiNeural', 'ko-KR-InJoonNeural'],
  'zh-CN': ['zh-CN-XiaoxiaoNeural', 'zh-CN-YunxiNeural'],
};

export const EDGE_VOICE_CATALOG: EdgeVoiceDescriptor[] = Object.entries(EDGE_TTS_VOICES).flatMap(
  ([lang, ids]) =>
    ids.map((id, index) => ({
      voiceURI: id,
      name: `${id.replace(`${lang}-`, '').replace('Neural', '')} (Edge)`,
      lang,
      localService: false as const,
      default: lang === 'id-ID' && index === 0,
    })),
);

export const EDGE_TTS_VOICE_IDS = new Set(EDGE_VOICE_CATALOG.map((v) => v.voiceURI));

const ALLOWED_ORIGINS = new Set([
  'https://katakecil.vercel.app',
  'https://localhost',
  'capacitor://localhost',
]);

const BLOCKED_COUNTRIES = new Set(['KR']);

const rateBuckets = new Map<string, { count: number; resetAt: number }>();

export const resetRateLimitForTest = () => {
  rateBuckets.clear();
};

const toHex = (bytes: Uint8Array) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();

const rol16 = (x: number) => ((x << 16) | (x >>> 16)) >>> 0;

const toWords = (bytes: Uint8Array) => {
  const padded = new Uint8Array(Math.ceil(bytes.length / 8) * 8);
  padded.set(bytes);
  const view = new DataView(padded.buffer);
  return Array.from({ length: padded.length / 4 }, (_, i) => view.getUint32(i * 4, true));
};

const cs64WordSwap = (words: number[], a: number, b: number) => {
  let acc = 0;
  let last = 0;
  for (let i = 0; i < words.length; i += 2) {
    const x = words[i]!;
    const y = words[i + 1]!;
    let t = rol16((Math.imul(rol16(x), 0xef0569fb) + Math.imul(x, a)) >>> 0);
    let q = Math.imul(t, 0x76f50f34) >>> 0;
    acc = (acc + Math.imul(rol16(q), 0xc3efea97) + q) >>> 0;
    t = rol16((Math.imul(rol16(y), 0xc31713db) + Math.imul(y, b)) >>> 0);
    q = Math.imul(t, 0x1881ce3c) >>> 0;
    last = (Math.imul(rol16(q), 0x35bd1ec9) + q) >>> 0;
    acc = (acc + last) >>> 0;
  }
  return [last, acc];
};

const cs64Reversible = (words: number[], a: number, b: number) => {
  let state = 0;
  let acc = 0;
  for (let i = 0; i < words.length; i += 2) {
    state = Math.imul(state + words[i]!, a) >>> 0;
    for (const c of [0xcf98b111, 0x87085b9f, 0x12ceb96d, 0x257e1d83]) {
      state = Math.imul(rol16(state), c) >>> 0;
    }
    let t = Math.imul(words[i + 1]! + state, b) >>> 0;
    t = Math.imul(rol16(t), 0xa27416f5) >>> 0;
    t = rol16(Math.imul(rol16(t), 0xd38396ff) >>> 0);
    acc = (acc + state) >>> 0;
    state = Math.imul(rol16(Math.imul(t, 0x7c932b89) >>> 0), 0xbfa49f69) >>> 0;
    acc = (acc + state) >>> 0;
  }
  return [state, acc];
};

export const generateSecMsGec = (now = Date.now()) => {
  let ticks = Math.floor(now / 1000) + WIN_EPOCH_OFFSET;
  ticks -= ticks % 300;
  ticks *= S_TO_NS / 100;
  const suffix = new TextEncoder().encode(`${ticks.toFixed(0)}${EDGE_API_TOKEN}`);
  const data = new Uint8Array(GEC_PREFIX_LENGTH + suffix.length);
  const view = new DataView(data.buffer);
  GEC_PREFIX_WORDS.forEach((word, i) => view.setUint32(i * 4, word, true));
  data.set(suffix, GEC_PREFIX_LENGTH);
  const digest = new Uint8Array(createHash('sha256').update(data).digest());
  const words = toWords(data);
  const [key0, key1] = toWords(digest);
  const a = (key0! | 1) >>> 0;
  const b = (key1! | 1) >>> 0;
  const [s0, s1] = cs64WordSwap(words, a, b);
  const [r0, r1] = cs64Reversible(words, a, b);
  const cs64 = new DataView(new ArrayBuffer(8));
  cs64.setUint32(0, s0! ^ r0!, true);
  cs64.setUint32(4, s1! ^ r1!, true);
  return `${toHex(new Uint8Array(cs64.buffer))}-${toHex(digest)}`;
};

const escapeXml = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

export const formatEdgeProsodyRate = (rate: number): string => {
  const safe = Number.isFinite(rate) ? Math.min(2, Math.max(0.5, rate)) : 1;
  const pct = Math.round((safe - 1) * 100);
  return `${pct >= 0 ? '+' : ''}${pct}%`;
};

export const buildEdgeSSML = (lang: string, text: string, voice: string, rate: number) =>
  `<speak version="1.0" xml:lang="${escapeXml(lang)}"><voice name="${escapeXml(voice)}"><prosody rate="${formatEdgeProsodyRate(rate)}">${escapeXml(text)}</prosody></voice></speak>`;

const parseMetadataBody = (body: string): EdgeWordBoundary[] => {
  try {
    const parsed = JSON.parse(body) as {
      Metadata?: Array<{ Type?: string; Data?: { Offset?: number; Duration?: number; text?: { Text?: string } } }>;
    };
    const out: EdgeWordBoundary[] = [];
    for (const entry of parsed.Metadata ?? []) {
      if (entry.Type !== 'WordBoundary') continue;
      const offset = entry.Data?.Offset;
      const text = entry.Data?.text?.Text;
      if (typeof offset !== 'number' || typeof text !== 'string' || !text) continue;
      out.push({ offset, duration: entry.Data?.Duration ?? 0, text });
    }
    return out;
  } catch {
    return [];
  }
};

const parseMessageHeaders = (message: string) => {
  const lines = message.split('\n');
  const headers: Record<string, string> = {};
  let idx = 0;
  for (; idx < lines.length; idx++) {
    const line = lines[idx]!.trim();
    if (!line) break;
    const sep = line.indexOf(':');
    if (sep === -1) continue;
    headers[line.slice(0, sep).trim()] = line.slice(sep + 1).trim();
  }
  return { headers, body: lines.slice(idx + 1).join('\n') };
};

export interface EdgeSynthesisOutput {
  audio: Uint8Array;
  boundaries: EdgeWordBoundary[];
}

export async function synthesizeEdgeSpeech(params: {
  text: string;
  voice: string;
  lang: string;
  rate: number;
}): Promise<EdgeSynthesisOutput> {
  const connectId = randomBytes(16).toString('hex').toUpperCase();
  const query = new URLSearchParams({
    ConnectionId: connectId,
    'Ocp-Apim-Subscription-Key': EDGE_API_TOKEN,
    'Sec-MS-GEC': generateSecMsGec(),
    'Sec-MS-GEC-Version': `2-${CHROMIUM_FULL_VERSION}`,
  });
  const url = `${EDGE_SPEECH_URL}?${query.toString()}`;
  const muid = randomBytes(16).toString('hex').toUpperCase();
  const date = new Date().toString();
  const headers = {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' +
      ` (KHTML, like Gecko) Chrome/${CHROMIUM_MAJOR_VERSION}.0.0.0 Safari/537.36` +
      ` Edg/${CHROMIUM_MAJOR_VERSION}.0.0.0`,
    'Accept-Encoding': 'gzip, deflate, br, zstd',
    'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
    Pragma: 'no-cache',
    'Cache-Control': 'no-cache',
    Origin: 'chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold',
    Cookie: `muid=${muid};`,
  };
  const configFrame =
    `Content-Type: application/json; charset=utf-8\r\nPath: speech.config\r\nX-Timestamp: ${date}\r\n\r\n` +
    JSON.stringify({
      context: {
        synthesis: {
          audio: {
            metadataoptions: { sentenceBoundaryEnabled: false, wordBoundaryEnabled: true },
            outputFormat: 'audio-24khz-96kbitrate-mono-mp3',
          },
        },
      },
    });
  const ssmlFrame =
    `Content-Type: application/ssml+xml\r\nPath: ssml\r\nX-RequestId: ${connectId}\r\nX-Timestamp: ${date}\r\n\r\n` +
    buildEdgeSSML(params.lang, params.text, params.voice, params.rate);

  const NodeWebSocket = globalThis.WebSocket as unknown as new (
    target: string,
    options?: { headers?: Record<string, string> },
  ) => WebSocket;

  return new Promise<EdgeSynthesisOutput>((resolve, reject) => {
    const ws = new NodeWebSocket(url, { headers });
    ws.binaryType = 'arraybuffer';
    const chunks: Uint8Array[] = [];
    const boundaries: EdgeWordBoundary[] = [];
    let settled = false;
    let pendingBinary: Promise<void> = Promise.resolve();
    let timer: ReturnType<typeof setTimeout> | null = null;

    const finish = (complete: () => void) => {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      timer = null;
      try {
        ws.close();
      } catch {
        // Ignore close errors.
      }
      complete();
    };

    const armTimer = () => {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        finish(() => reject(new Error('Edge TTS timed out waiting for audio.')));
      }, WS_TIMEOUT_MS);
    };

    const pushBinary = (raw: ArrayBuffer | ArrayBufferView) => {
      const view =
        raw instanceof ArrayBuffer
          ? new Uint8Array(raw)
          : new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
      if (view.byteLength < 2) return;
      const headerLength = new DataView(view.buffer, view.byteOffset, view.byteLength).getUint16(0, false);
      if (view.byteLength <= headerLength + 2) return;
      const frameHeader = new TextDecoder('latin1').decode(view.subarray(2, 2 + headerLength));
      if (!/Path:\s*audio/i.test(frameHeader)) return;
      chunks.push(view.subarray(2 + headerLength).slice());
    };

    const mergeChunks = () => {
      const total = chunks.reduce((sum, part) => sum + part.byteLength, 0);
      const out = new Uint8Array(total);
      let offset = 0;
      for (const part of chunks) {
        out.set(part, offset);
        offset += part.byteLength;
      }
      return out;
    };

    armTimer();

    ws.addEventListener('open', () => {
      if (settled) return;
      armTimer();
      ws.send(configFrame);
      ws.send(ssmlFrame);
    });

    ws.addEventListener('message', (event) => {
      if (settled) return;
      armTimer();
      const data = event.data as unknown;
      if (typeof data === 'string') {
        const parsed = parseMessageHeaders(data);
        if (parsed.headers['Path'] === 'audio.metadata') {
          boundaries.push(...parseMetadataBody(parsed.body.trim()));
        } else if (parsed.headers['Path'] === 'turn.end') {
          void pendingBinary.then(() => {
            const audio = mergeChunks();
            finish(() => {
              if (!audio.byteLength) {
                reject(new Error('No audio data received.'));
              } else {
                resolve({ audio, boundaries });
              }
            });
          });
        }
        return;
      }
      if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
        pendingBinary = pendingBinary.then(() => pushBinary(data));
      } else if (typeof Blob !== 'undefined' && data instanceof Blob) {
        pendingBinary = pendingBinary.then(async () => pushBinary(await data.arrayBuffer()));
      }
    });

    ws.addEventListener('close', () => {
      void pendingBinary.then(() => {
        finish(() => reject(new Error('WebSocket closed before audio completed.')));
      });
    });

    ws.addEventListener('error', () => {
      finish(() => reject(new Error('WebSocket error occurred.')));
    });
  });
}

const isAllowedOrigin = (request: Request): string | null => {
  const origin = request.headers.get('origin');
  if (!origin) return null;
  if (ALLOWED_ORIGINS.has(origin)) return origin;

  try {
    const parsed = new URL(origin);
    const requestHost = (
      request.headers.get('x-forwarded-host') ||
      request.headers.get('host') ||
      ''
    )
      .split(',')[0]
      ?.trim()
      .toLowerCase();
    if (requestHost && parsed.host.toLowerCase() === requestHost) {
      return origin;
    }
    if (
      parsed.protocol === 'https:' &&
      /^katakecil(?:-[a-z0-9-]+)?\.vercel\.app$/i.test(parsed.hostname)
    ) {
      return origin;
    }
  } catch {
    return '';
  }
  return '';
};

const checkRateLimit = (ip: string, now = Date.now()): boolean => {
  if (rateBuckets.size > MAX_TRACKED_IPS) {
    for (const [key, entry] of rateBuckets) {
      if (entry.resetAt <= now) rateBuckets.delete(key);
    }
  }
  const bucket = rateBuckets.get(ip);
  if (!bucket || bucket.resetAt <= now) {
    rateBuckets.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return true;
  }
  if (bucket.count >= RATE_LIMIT_MAX_REQUESTS) return false;
  bucket.count += 1;
  return true;
};

const pickDefaultVoice = (lang: string): string => {
  const prefix = lang.toLowerCase().split('-')[0];
  const match = EDGE_VOICE_CATALOG.find((v) => v.lang.toLowerCase().startsWith(prefix || 'id'));
  return match?.voiceURI || 'id-ID-GadisNeural';
};

export async function handleEdgeTTSRequest(
  request: Request,
  synthesize: typeof synthesizeEdgeSpeech = synthesizeEdgeSpeech,
): Promise<Response> {
  const country = request.headers.get('x-vercel-ip-country')?.trim().toUpperCase();
  if (country && BLOCKED_COUNTRIES.has(country)) {
    return Response.json({ error: 'Access denied' }, { status: 403 });
  }
  const allowedOrigin = isAllowedOrigin(request);
  if (allowedOrigin === '') {
    return Response.json({ error: 'Origin not allowed' }, { status: 403 });
  }
  const secFetchSite = request.headers.get('sec-fetch-site');
  if (secFetchSite === 'cross-site' && !allowedOrigin) {
    return Response.json({ error: 'Cross-site request blocked' }, { status: 403 });
  }

  const corsHeaders: Record<string, string> = {
    'X-Content-Type-Options': 'nosniff',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Expose-Headers': WORD_BOUNDARIES_HEADER,
    ...(allowedOrigin ? { 'Access-Control-Allow-Origin': allowedOrigin, Vary: 'Origin' } : {}),
  };

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  if (request.method === 'GET') {
    return Response.json(
      { voices: EDGE_VOICE_CATALOG },
      { status: 200, headers: { ...corsHeaders, 'Cache-Control': 'public, max-age=3600' } },
    );
  }

  if (request.method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, { status: 405, headers: corsHeaders });
  }

  const ip =
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip')?.trim() ||
    'unknown';
  if (!checkRateLimit(ip)) {
    return Response.json(
      { error: 'Too many TTS requests. Please wait a moment.' },
      { status: 429, headers: corsHeaders },
    );
  }

  const declaredLength = Number(request.headers.get('content-length') || 0);
  if (Number.isFinite(declaredLength) && declaredLength > 32_768) {
    return Response.json({ error: 'Payload too large' }, { status: 413, headers: corsHeaders });
  }

  let body: unknown;
  try {
    const rawBody = await request.text();
    if (Buffer.byteLength(rawBody, 'utf8') > 32_768) {
      return Response.json({ error: 'Payload too large' }, { status: 413, headers: corsHeaders });
    }
    body = JSON.parse(rawBody);
  } catch {
    return Response.json({ error: 'Invalid JSON body' }, { status: 400, headers: corsHeaders });
  }

  if (!body || typeof body !== 'object') {
    return Response.json({ error: 'Invalid payload' }, { status: 400, headers: corsHeaders });
  }

  const payload = body as Record<string, unknown>;
  const text = typeof payload['input'] === 'string' ? payload['input'].trim() : '';
  if (!text) {
    return Response.json({ error: 'Missing TTS text' }, { status: 400, headers: corsHeaders });
  }
  if (text.length > MAX_INPUT_CHARS) {
    return Response.json(
      { error: `TTS text exceeds ${MAX_INPUT_CHARS} characters` },
      { status: 400, headers: corsHeaders },
    );
  }

  const lang = typeof payload['lang'] === 'string' ? payload['lang'].trim() : 'id-ID';
  if (!lang || lang.length > 20 || !/^[a-zA-Z0-9-]+$/.test(lang)) {
    return Response.json({ error: 'Invalid language' }, { status: 400, headers: corsHeaders });
  }

  const requestedVoice = typeof payload['voice'] === 'string' ? payload['voice'].trim() : '';
  const voice = requestedVoice || pickDefaultVoice(lang);
  if (!EDGE_TTS_VOICE_IDS.has(voice)) {
    return Response.json({ error: 'Unsupported Edge TTS voice' }, { status: 400, headers: corsHeaders });
  }

  const rawRate = typeof payload['rate'] === 'number' ? payload['rate'] : 1;
  const rate = Number.isFinite(rawRate) ? Math.min(2, Math.max(0.5, rawRate)) : 1;

  try {
    const result = await synthesize({ text, voice, lang, rate });
    return new Response(result.audio.slice().buffer, {
      status: 200,
      headers: {
        ...corsHeaders,
        'Content-Type': 'audio/mpeg',
        'Cache-Control': 'private, max-age=3600',
        [WORD_BOUNDARIES_HEADER]: encodeURIComponent(JSON.stringify(result.boundaries)),
      },
    });
  } catch (error) {
    console.error('Edge TTS failed:', error instanceof Error ? error.message : 'unknown');
    return Response.json(
      { error: 'Edge TTS synthesis failed' },
      { status: 502, headers: corsHeaders },
    );
  }
}

export function GET(request: Request): Promise<Response> {
  return handleEdgeTTSRequest(request);
}

export function POST(request: Request): Promise<Response> {
  return handleEdgeTTSRequest(request);
}

export function OPTIONS(request: Request): Promise<Response> {
  return handleEdgeTTSRequest(request);
}
