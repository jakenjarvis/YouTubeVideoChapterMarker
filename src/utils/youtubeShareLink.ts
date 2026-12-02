import type { ChapterEntry } from '../types/video.ts';
import { extractYouTubeVideoId } from './youtube.ts';

export const YOUTUBE_LINK_PARAM = 'youtube';
export const YOUTUBE_START_TIME_PARAM = 't';
export const YOUTUBE_AUTO_IMPORT_PARAM = 'import';
export const SHARED_CHAPTERS_HASH_KEY = 'c';

export const MAX_SHARED_CHAPTER_ENTRIES = 500;
export const MAX_SHARED_CHAPTER_TITLE_LENGTH = 200;
export const MAX_RAW_CHAPTER_TOKEN_LENGTH = 24_000;
export const MAX_DECOMPRESSED_CHAPTER_BYTES = 65_536;
export const MAX_START_TIME_SECONDS = 864_000; // 240 hours
export const LONG_SHARE_URL_THRESHOLD = 2_000;

export interface IncomingYouTubeLink {
  /** True when the URL contained ?youtube=, ?v=, or ?url= (even if invalid). */
  hasRawParam: boolean;
  /** Validated 11-character YouTube Video ID, or null if missing/invalid. */
  videoId: string | null;
  /** Whether to auto-import description chapters (default true; false when import=0 / import=false). */
  autoImportChapters: boolean;
  /** Optional initial seek position in seconds parsed from ?t=. */
  startSec: number | null;
  /** Optional raw #c=... shared chapter payload token. */
  sharedChaptersToken: string | null;
}

export interface SharedChapterItem {
  timeSec: number | null;
  title: string;
}

export interface EncodeSharedChaptersResult {
  token: string;
  entryCount: number;
  compressed: boolean;
  truncated: boolean;
  overLimit: boolean;
}

export type DecodeSharedChaptersResult =
  | {
      ok: true;
      entries: SharedChapterItem[];
      truncated: boolean;
    }
  | {
      ok: false;
      reason: 'empty' | 'too-large' | 'invalid-format' | 'decompression-failed';
    };

export interface BuildYouTubeShareUrlOptions {
  origin: string;
  locale: string;
  lockLocale: boolean;
  videoId: string;
  autoImportChapters: boolean;
  startSec?: number | null;
  includeChapters?: boolean;
  entries?: readonly ChapterEntry[];
}

export interface BuildYouTubeShareUrlResult {
  url: string;
  length: number;
  isLongUrl: boolean;
  isOverLimit: boolean;
  includedChapterCount: number;
  chaptersTruncated: boolean;
}

const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const CONTROL_CHARS_RE = /[\x00-\x1f\x7f]/g;
const HAS_CONTROL_CHARS_RE = /[\x00-\x1f\x7f]/;
const SAFE_LOCALE_SEGMENT_RE = /^[a-z]{2}(?:-[a-z0-9]{2,4})?$/i;

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    let chunk = '';
    for (let j = 0; j < slice.length; j++) {
      chunk += String.fromCharCode(slice[j]);
    }
    binary += chunk;
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(input: string): Uint8Array | null {
  if (!input || !BASE64URL_RE.test(input)) return null;
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (input.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

async function compressDeflateRaw(data: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const cs = new CompressionStream('deflate-raw');
    const writer = cs.writable.getWriter();
    const copy = new Uint8Array(data.byteLength);
    copy.set(data);
    const writePromise = writer.write(copy).then(() => writer.close());
    const reader = cs.readable.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        total += value.byteLength;
      }
    }
    await writePromise;
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  } catch {
    return null;
  }
}

/**
 * Inflates deflate-raw bytes while enforcing a hard streaming decompressed byte limit
 * to protect against zip-bomb / memory-exhaustion payloads.
 */
async function decompressDeflateRaw(
  data: Uint8Array,
  maxBytes: number
): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; reason: 'too-large' | 'decompression-failed' }> {
  if (typeof DecompressionStream === 'undefined') {
    return { ok: false, reason: 'decompression-failed' };
  }
  try {
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    const copy = new Uint8Array(data.byteLength);
    copy.set(data);
    // Catch writer rejections gracefully if reader aborts early on oversized stream
    const writePromise = writer.write(copy).then(() => writer.close()).catch(() => {});
    const reader = ds.readable.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          await writePromise;
          return { ok: false, reason: 'too-large' };
        }
        chunks.push(value);
      }
    }
    await writePromise;
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { ok: true, bytes: out };
  } catch {
    return { ok: false, reason: 'decompression-failed' };
  }
}

/**
 * Parses start-time strings such as "90", "90s", "1m30s", "1h2m3s", "01:30", or "01:02:03"
 * into non-negative whole seconds. Returns null on invalid or out-of-range input.
 */
export function parseStartTimeInput(raw: string | null | undefined): number | null {
  if (!raw || typeof raw !== 'string') return null;
  if (HAS_CONTROL_CHARS_RE.test(raw)) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 32) return null;

  if (/^\d+(?:\.\d{1,3})?s?$/i.test(trimmed)) {
    const secs = Math.floor(Number(trimmed.replace(/s$/i, '')));
    return Number.isFinite(secs) && secs >= 0 && secs <= MAX_START_TIME_SECONDS ? secs : null;
  }

  const hmsColon = /^(\d{1,3}):([0-5]\d):([0-5]\d)$/.exec(trimmed);
  if (hmsColon) {
    const secs =
      parseInt(hmsColon[1], 10) * 3600 +
      parseInt(hmsColon[2], 10) * 60 +
      parseInt(hmsColon[3], 10);
    return secs <= MAX_START_TIME_SECONDS ? secs : null;
  }

  const msColon = /^(\d{1,4}):([0-5]\d)$/.exec(trimmed);
  if (msColon) {
    const secs = parseInt(msColon[1], 10) * 60 + parseInt(msColon[2], 10);
    return secs <= MAX_START_TIME_SECONDS ? secs : null;
  }

  const unitMatch = /^(?:(\d{1,3})h)?(?:(\d{1,4})m)?(?:(\d{1,5})s)?$/i.exec(trimmed);
  if (unitMatch && (unitMatch[1] || unitMatch[2] || unitMatch[3])) {
    const h = unitMatch[1] ? parseInt(unitMatch[1], 10) : 0;
    const m = unitMatch[2] ? parseInt(unitMatch[2], 10) : 0;
    const s = unitMatch[3] ? parseInt(unitMatch[3], 10) : 0;
    const secs = h * 3600 + m * 60 + s;
    return secs <= MAX_START_TIME_SECONDS ? secs : null;
  }

  return null;
}

function extractHashParam(hash: string, key: string): string | null {
  if (!hash) return null;
  const stripped = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!stripped) return null;
  const parts = stripped.split('&');
  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const k = part.slice(0, eqIdx).trim();
    if (k === key) {
      const val = part.slice(eqIdx + 1).trim();
      return val || null;
    }
  }
  return null;
}

/**
 * Reads incoming YouTube deep-link parameters from query string & URL fragment.
 * Canonical parameter is ?youtube=<videoId>, while also accepting full YouTube URLs
 * and legacy aliases (?v= and ?url=).
 */
export function parseIncomingYouTubeLink(search: string, hash = ''): IncomingYouTubeLink | null {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const rawCandidate =
    params.get(YOUTUBE_LINK_PARAM) ?? params.get('v') ?? params.get('url');

  if (rawCandidate === null) {
    return null;
  }

  const trimmedCandidate = rawCandidate.trim();
  const videoId = extractYouTubeVideoId(trimmedCandidate);

  const rawImport = params.get(YOUTUBE_AUTO_IMPORT_PARAM)?.trim().toLowerCase();
  const autoImportChapters = rawImport !== '0' && rawImport !== 'false';

  const startSec = parseStartTimeInput(params.get(YOUTUBE_START_TIME_PARAM));
  const sharedChaptersToken = extractHashParam(hash, SHARED_CHAPTERS_HASH_KEY);

  return {
    hasRawParam: trimmedCandidate.length > 0 || rawCandidate !== null,
    videoId,
    autoImportChapters,
    startSec,
    sharedChaptersToken,
  };
}

function sanitizeChapterTitle(raw: string): string {
  return raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(CONTROL_CHARS_RE, '')
    .trim()
    .slice(0, MAX_SHARED_CHAPTER_TITLE_LENGTH);
}

function formatCompactSeconds(timeSec: number): string {
  const clamped = Math.max(0, Math.min(MAX_START_TIME_SECONDS, timeSec));
  const rounded = Math.round(clamped * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

/**
 * Serializes order-preserving ChapterEntry rows into a compact URL-safe fragment token.
 * Uses browser/Node native deflate-raw compression (`z1.`) with plain UTF-8 (`p1.`) fallback.
 */
export async function encodeSharedChapters(
  entries: readonly ChapterEntry[]
): Promise<EncodeSharedChaptersResult> {
  const truncated = entries.length > MAX_SHARED_CHAPTER_ENTRIES;
  const bounded = entries.slice(0, MAX_SHARED_CHAPTER_ENTRIES);
  const lines: string[] = [];

  for (const item of bounded) {
    const cleanTitle = sanitizeChapterTitle(item.title ?? '');
    if (item.timeSec !== null && Number.isFinite(item.timeSec) && item.timeSec >= 0) {
      const ts = formatCompactSeconds(item.timeSec);
      lines.push(cleanTitle ? `${ts}\t${cleanTitle}` : ts);
    } else if (cleanTitle) {
      lines.push(`\t${cleanTitle}`);
    }
  }

  if (lines.length === 0) {
    return {
      token: '',
      entryCount: 0,
      compressed: false,
      truncated,
      overLimit: false,
    };
  }

  const rawText = lines.join('\n');
  const rawBytes = new TextEncoder().encode(rawText);
  const plainToken = `p1.${bytesToBase64Url(rawBytes)}`;

  const compressedBytes = await compressDeflateRaw(rawBytes);
  let token = plainToken;
  let compressed = false;

  if (compressedBytes) {
    const zippedToken = `z1.${bytesToBase64Url(compressedBytes)}`;
    if (zippedToken.length < plainToken.length) {
      token = zippedToken;
      compressed = true;
    }
  }

  return {
    token,
    entryCount: lines.length,
    compressed,
    truncated,
    overLimit: token.length > MAX_RAW_CHAPTER_TOKEN_LENGTH,
  };
}

/**
 * Decodes and strictly validates a `#c=...` shared chapter payload token.
 */
export async function decodeSharedChapters(token: string): Promise<DecodeSharedChaptersResult> {
  if (!token || typeof token !== 'string') {
    return { ok: false, reason: 'empty' };
  }
  const trimmed = token.trim();
  if (!trimmed) {
    return { ok: false, reason: 'empty' };
  }
  if (trimmed.length > MAX_RAW_CHAPTER_TOKEN_LENGTH) {
    return { ok: false, reason: 'too-large' };
  }

  const dotIdx = trimmed.indexOf('.');
  if (dotIdx !== 2) {
    return { ok: false, reason: 'invalid-format' };
  }
  const prefix = trimmed.slice(0, 2);
  const payload = trimmed.slice(3);
  if (prefix !== 'z1' && prefix !== 'p1') {
    return { ok: false, reason: 'invalid-format' };
  }

  const rawPayloadBytes = base64UrlToBytes(payload);
  if (!rawPayloadBytes || rawPayloadBytes.byteLength === 0) {
    return { ok: false, reason: 'invalid-format' };
  }

  let decodedBytes: Uint8Array;
  if (prefix === 'z1') {
    const inflated = await decompressDeflateRaw(rawPayloadBytes, MAX_DECOMPRESSED_CHAPTER_BYTES);
    if (!inflated.ok) {
      return inflated;
    }
    decodedBytes = inflated.bytes;
  } else {
    if (rawPayloadBytes.byteLength > MAX_DECOMPRESSED_CHAPTER_BYTES) {
      return { ok: false, reason: 'too-large' };
    }
    decodedBytes = rawPayloadBytes;
  }

  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(decodedBytes);
  } catch {
    return { ok: false, reason: 'invalid-format' };
  }

  const rawLines = text.split('\n');
  const entries: SharedChapterItem[] = [];
  let truncated = false;

  for (const rawLine of rawLines) {
    if (!rawLine) continue;
    if (entries.length >= MAX_SHARED_CHAPTER_ENTRIES) {
      truncated = true;
      break;
    }
    const tabIdx = rawLine.indexOf('\t');
    if (tabIdx === -1) {
      const sec = Number(rawLine.trim());
      if (Number.isFinite(sec) && sec >= 0 && sec <= MAX_START_TIME_SECONDS) {
        entries.push({ timeSec: sec, title: '' });
      }
      continue;
    }

    const timePart = rawLine.slice(0, tabIdx).trim();
    const titlePart = sanitizeChapterTitle(rawLine.slice(tabIdx + 1));

    if (!timePart) {
      if (titlePart) {
        entries.push({ timeSec: null, title: titlePart });
      }
      continue;
    }

    const sec = Number(timePart);
    if (Number.isFinite(sec) && sec >= 0 && sec <= MAX_START_TIME_SECONDS) {
      entries.push({ timeSec: sec, title: titlePart });
    }
  }

  if (entries.length === 0) {
    return { ok: false, reason: 'invalid-format' };
  }

  return { ok: true, entries, truncated };
}

/**
 * Builds a canonical shareable URL for opening a YouTube video (and optional settings / chapters).
 */
export async function buildYouTubeShareUrl(
  options: BuildYouTubeShareUrlOptions
): Promise<BuildYouTubeShareUrlResult | null> {
  const validId = extractYouTubeVideoId(options.videoId);
  if (!validId) return null;

  let baseOrigin: string;
  try {
    const parsedOrigin = new URL(options.origin);
    if (parsedOrigin.protocol !== 'http:' && parsedOrigin.protocol !== 'https:') {
      return null;
    }
    baseOrigin = parsedOrigin.origin;
  } catch {
    return null;
  }

  const localePath =
    options.lockLocale && SAFE_LOCALE_SEGMENT_RE.test(options.locale)
      ? `/${options.locale.toLowerCase()}/`
      : '/';

  const url = new URL(localePath, baseOrigin);
  url.searchParams.set(YOUTUBE_LINK_PARAM, validId);

  let includedChapterCount = 0;
  let chaptersTruncated = false;
  let isOverLimit = false;

  const shouldEmbedChapters = Boolean(options.includeChapters && options.entries && options.entries.length > 0);

  if (shouldEmbedChapters && options.entries) {
    const encoded = await encodeSharedChapters(options.entries);
    if (encoded.token && !encoded.overLimit) {
      url.hash = `${SHARED_CHAPTERS_HASH_KEY}=${encoded.token}`;
      includedChapterCount = encoded.entryCount;
      chaptersTruncated = encoded.truncated;
    } else if (encoded.overLimit) {
      isOverLimit = true;
      includedChapterCount = encoded.entryCount;
      chaptersTruncated = encoded.truncated;
    }
  }

  if (!options.autoImportChapters && includedChapterCount === 0) {
    url.searchParams.set(YOUTUBE_AUTO_IMPORT_PARAM, '0');
  }

  if (
    typeof options.startSec === 'number' &&
    Number.isFinite(options.startSec) &&
    options.startSec > 0
  ) {
    const clampedStart = Math.min(MAX_START_TIME_SECONDS, Math.floor(options.startSec));
    if (clampedStart > 0) {
      url.searchParams.set(YOUTUBE_START_TIME_PARAM, String(clampedStart));
    }
  }

  const finalUrl = url.toString();
  return {
    url: finalUrl,
    length: finalUrl.length,
    isLongUrl: finalUrl.length > LONG_SHARE_URL_THRESHOLD,
    isOverLimit,
    includedChapterCount,
    chaptersTruncated,
  };
}

/**
 * Syncs the browser address bar to ?youtube=<videoId> via history.replaceState
 * without touching browser history stack or breaking locale paths.
 */
export function syncAddressBarForYouTube(
  videoId: string,
  options?: { preserveChapterHash?: boolean }
): void {
  if (typeof window === 'undefined') return;
  const validId = extractYouTubeVideoId(videoId);
  if (!validId) return;

  try {
    const url = new URL(window.location.href);
    url.searchParams.set(YOUTUBE_LINK_PARAM, validId);
    url.searchParams.delete('v');
    url.searchParams.delete('url');
    url.searchParams.delete(YOUTUBE_START_TIME_PARAM);
    url.searchParams.delete(YOUTUBE_AUTO_IMPORT_PARAM);

    if (!options?.preserveChapterHash && extractHashParam(url.hash, SHARED_CHAPTERS_HASH_KEY)) {
      url.hash = '';
    }

    const nextHref = url.toString();
    if (nextHref !== window.location.href) {
      window.history.replaceState(window.history.state, '', nextHref);
    }
  } catch {
    // Ignore history API restrictions in sandboxed environments
  }
}

/**
 * Clears YouTube deep-link query params and shared chapter hash from the address bar
 * (used when switching to a local video file or returning to the top screen).
 */
export function clearYouTubeFromAddressBar(): void {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    url.searchParams.delete(YOUTUBE_LINK_PARAM);
    url.searchParams.delete('v');
    url.searchParams.delete('url');
    url.searchParams.delete(YOUTUBE_START_TIME_PARAM);
    url.searchParams.delete(YOUTUBE_AUTO_IMPORT_PARAM);
    if (extractHashParam(url.hash, SHARED_CHAPTERS_HASH_KEY)) {
      url.hash = '';
    }
    const nextHref = url.toString();
    if (nextHref !== window.location.href) {
      window.history.replaceState(window.history.state, '', nextHref);
    }
  } catch {
    // Ignore history API restrictions
  }
}

/**
 * Removes only the `#c=...` shared chapter hash once the user starts modifying chapters,
 * while preserving `?youtube=<videoId>` in the address bar.
 */
export function clearSharedChapterHashFromAddressBar(): void {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    if (!extractHashParam(url.hash, SHARED_CHAPTERS_HASH_KEY)) return;
    url.hash = '';
    window.history.replaceState(window.history.state, '', url.toString());
  } catch {
    // Ignore history API restrictions
  }
}
