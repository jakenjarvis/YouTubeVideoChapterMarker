import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import type { ChapterEntry } from '../src/types/video.ts';
import {
  buildYouTubeShareUrl,
  decodeSharedChapters,
  encodeSharedChapters,
  MAX_DECOMPRESSED_CHAPTER_BYTES,
  MAX_RAW_CHAPTER_TOKEN_LENGTH,
  MAX_SHARED_CHAPTER_ENTRIES,
  parseIncomingYouTubeLink,
  parseStartTimeInput,
} from '../src/utils/youtubeShareLink.ts';

describe('parseStartTimeInput', () => {
  it('parses numeric seconds, colon formats, and h/m/s notations', () => {
    assert.equal(parseStartTimeInput('0'), 0);
    assert.equal(parseStartTimeInput('90'), 90);
    assert.equal(parseStartTimeInput('90s'), 90);
    assert.equal(parseStartTimeInput('01:30'), 90);
    assert.equal(parseStartTimeInput('1:02:03'), 3723);
    assert.equal(parseStartTimeInput('1m30s'), 90);
    assert.equal(parseStartTimeInput('1h2m3s'), 3723);
  });

  it('rejects malformed, negative, or out-of-range values', () => {
    assert.equal(parseStartTimeInput(''), null);
    assert.equal(parseStartTimeInput('-10'), null);
    assert.equal(parseStartTimeInput('99:99'), null);
    assert.equal(parseStartTimeInput('abc'), null);
    assert.equal(parseStartTimeInput('9999999'), null);
    assert.equal(parseStartTimeInput('10\r\n'), null);
  });
});

describe('parseIncomingYouTubeLink', () => {
  it('parses canonical ?youtube=<videoId> with optional flags and #c= hash', () => {
    const parsed = parseIncomingYouTubeLink(
      '?youtube=dQw4w9WgXcQ&import=0&t=1m35s',
      '#c=p1.MAkKSW50cm8'
    );
    assert.deepEqual(parsed, {
      hasRawParam: true,
      videoId: 'dQw4w9WgXcQ',
      autoImportChapters: false,
      startSec: 95,
      sharedChaptersToken: 'p1.MAkKSW50cm8',
    });
  });

  it('accepts full YouTube URLs inside ?youtube= as well as ?v= and ?url= aliases', () => {
    const fromFull = parseIncomingYouTubeLink(
      `?youtube=${encodeURIComponent('https://youtu.be/dQw4w9WgXcQ')}`
    );
    assert.equal(fromFull?.videoId, 'dQw4w9WgXcQ');
    assert.equal(fromFull?.autoImportChapters, true);

    const fromV = parseIncomingYouTubeLink('?v=dQw4w9WgXcQ&t=45');
    assert.equal(fromV?.videoId, 'dQw4w9WgXcQ');
    assert.equal(fromV?.startSec, 45);

    const fromUrl = parseIncomingYouTubeLink(
      `?url=${encodeURIComponent('https://www.youtube.com/watch?v=dQw4w9WgXcQ')}`
    );
    assert.equal(fromUrl?.videoId, 'dQw4w9WgXcQ');
  });

  it('returns null when no YouTube parameter is present, and flags invalid hostile inputs cleanly', () => {
    assert.equal(parseIncomingYouTubeLink('?lang=ja'), null);

    const invalid = parseIncomingYouTubeLink('?youtube=https://evil.example/watch?v=dQw4w9WgXcQ');
    assert.equal(invalid?.hasRawParam, true);
    assert.equal(invalid?.videoId, null);

    const ssrf = parseIncomingYouTubeLink('?youtube=http://127.0.0.1/watch?v=dQw4w9WgXcQ');
    assert.equal(ssrf?.videoId, null);
  });
});

describe('encodeSharedChapters & decodeSharedChapters', () => {
  it('preserves exact order across timed chapters, marker-only rows, untimed titles, and Unicode/XSS text', async () => {
    const entries: ChapterEntry[] = [
      { id: '1', frameIndex: 0, timeSec: 0, title: 'イントロダクション' },
      { id: '2', frameIndex: 900, timeSec: 30, title: '' },
      { id: '3', frameIndex: null, timeSec: null, title: '時刻未確定のトピック' },
      { id: '4', frameIndex: 3600, timeSec: 120.5, title: '<script>alert("xss")</script> まとめ' },
    ];

    const encoded = await encodeSharedChapters(entries);
    assert.ok(encoded.token.startsWith('z1.') || encoded.token.startsWith('p1.'));
    assert.equal(encoded.entryCount, 4);
    assert.equal(encoded.overLimit, false);

    const decoded = await decodeSharedChapters(encoded.token);
    assert.equal(decoded.ok, true);
    if (decoded.ok) {
      assert.deepEqual(decoded.entries, [
        { timeSec: 0, title: 'イントロダクション' },
        { timeSec: 30, title: '' },
        { timeSec: null, title: '時刻未確定のトピック' },
        { timeSec: 120.5, title: '<script>alert("xss")</script> まとめ' },
      ]);
    }
  });

  it('compresses larger chapter lists effectively into compact z1 tokens', async () => {
    const entries: ChapterEntry[] = Array.from({ length: 40 }, (_, i) => ({
      id: `e-${i}`,
      frameIndex: i * 300,
      timeSec: i * 30,
      title: `Chapter ${i + 1}: Detailed walkthrough section ${i + 1}`,
    }));
    const encoded = await encodeSharedChapters(entries);
    assert.equal(encoded.compressed, true);
    assert.ok(encoded.token.startsWith('z1.'));
    assert.ok(encoded.token.length < 700, `Expected compact compressed token, got ${encoded.token.length}`);

    const decoded = await decodeSharedChapters(encoded.token);
    assert.equal(decoded.ok, true);
    if (decoded.ok) {
      assert.equal(decoded.entries.length, 40);
      assert.equal(decoded.entries[39].timeSec, 39 * 30);
    }
  });

  it('blocks zip-bomb payloads that inflate beyond MAX_DECOMPRESSED_CHAPTER_BYTES', async () => {
    // 256 KB of repeated zeros compresses into < 400 bytes of deflate-raw!
    const hugePayload = Buffer.from('0\t' + 'A'.repeat(MAX_DECOMPRESSED_CHAPTER_BYTES * 4), 'utf-8');
    const compressed = deflateRawSync(hugePayload);
    const bombToken =
      'z1.' +
      compressed
        .toString('base64')
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/g, '');

    assert.ok(bombToken.length < 1000, 'Bomb token itself is tiny before inflation');
    const decoded = await decodeSharedChapters(bombToken);
    assert.equal(decoded.ok, false);
    if (!decoded.ok) {
      assert.equal(decoded.reason, 'too-large');
    }
  });

  it('rejects oversized raw tokens, unknown prefixes, and corrupted data safely', async () => {
    const oversized = `p1.${'A'.repeat(MAX_RAW_CHAPTER_TOKEN_LENGTH + 10)}`;
    const res1 = await decodeSharedChapters(oversized);
    assert.equal(res1.ok, false);

    const res2 = await decodeSharedChapters('x9.AAAA');
    assert.equal(res2.ok, false);

    const res3 = await decodeSharedChapters('z1.not-valid-deflate-bytes');
    assert.equal(res3.ok, false);
  });

  it('caps encoded entries at MAX_SHARED_CHAPTER_ENTRIES', async () => {
    const entries: ChapterEntry[] = Array.from({ length: MAX_SHARED_CHAPTER_ENTRIES + 25 }, (_, i) => ({
      id: `cap-${i}`,
      frameIndex: i,
      timeSec: i,
      title: `T${i}`,
    }));
    const encoded = await encodeSharedChapters(entries);
    assert.equal(encoded.truncated, true);
    assert.equal(encoded.entryCount, MAX_SHARED_CHAPTER_ENTRIES);
  });
});

describe('buildYouTubeShareUrl', () => {
  it('builds minimal canonical ?youtube=<ID> URLs and respects locale lock, import=0, t, and #c=', async () => {
    const minimal = await buildYouTubeShareUrl({
      origin: 'https://youtube-video-chapter-marker.vercel.app',
      locale: 'ja',
      lockLocale: false,
      videoId: 'https://youtu.be/dQw4w9WgXcQ',
      autoImportChapters: true,
    });
    assert.equal(minimal?.url, 'https://youtube-video-chapter-marker.vercel.app/?youtube=dQw4w9WgXcQ');

    const withOptions = await buildYouTubeShareUrl({
      origin: 'https://youtube-video-chapter-marker.vercel.app',
      locale: 'ja',
      lockLocale: true,
      videoId: 'dQw4w9WgXcQ',
      autoImportChapters: false,
      startSec: 125.9,
    });
    assert.equal(
      withOptions?.url,
      'https://youtube-video-chapter-marker.vercel.app/ja/?youtube=dQw4w9WgXcQ&import=0&t=125'
    );

    const withChapters = await buildYouTubeShareUrl({
      origin: 'https://youtube-video-chapter-marker.vercel.app',
      locale: 'en',
      lockLocale: true,
      videoId: 'dQw4w9WgXcQ',
      autoImportChapters: false,
      startSec: 30,
      includeChapters: true,
      entries: [
        { id: '1', frameIndex: 0, timeSec: 0, title: 'Intro' },
        { id: '2', frameIndex: 900, timeSec: 30, title: 'Main' },
      ],
    });
    assert.ok(withChapters?.url.startsWith('https://youtube-video-chapter-marker.vercel.app/en/?youtube=dQw4w9WgXcQ&t=30#c='));
    assert.equal(withChapters?.includedChapterCount, 2);
  });

  it('rejects invalid origins or video IDs', async () => {
    assert.equal(
      await buildYouTubeShareUrl({
        origin: 'javascript:alert(1)',
        locale: 'en',
        lockLocale: false,
        videoId: 'dQw4w9WgXcQ',
        autoImportChapters: true,
      }),
      null
    );
    assert.equal(
      await buildYouTubeShareUrl({
        origin: 'https://youtube-video-chapter-marker.vercel.app',
        locale: 'en',
        lockLocale: false,
        videoId: 'bad-id',
        autoImportChapters: true,
      }),
      null
    );
  });
});
