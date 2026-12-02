import { describe, expect, it } from 'vitest';
import { inspectMedia, probeMp4, probeWav, sniffImage } from './media-probe.js';
import { AUDIO_MAX_MS, KIND_AUDIO, KIND_PHOTO, KIND_VIDEO, MAX_BYTES, VIDEO_MAX_MS } from './limits.js';
import { ERROR } from './errors.js';
import { HTML, JPEG, PNG, SVG, WEBP, makeMp4, makeWav } from '../../../api/profile/testing/fixtures.js';

const MAX_AUDIO_SECONDS = AUDIO_MAX_MS / 1000;
const MAX_VIDEO_SECONDS = VIDEO_MAX_MS / 1000;
const ONE_SAMPLE_SECONDS = 1 / 16_000;

/** The error code a call is rejected with. @param {() => unknown} call */
function codeOf(call) {
  try {
    call();
  } catch (error) {
    return error.code;
  }
  return null;
}

describe('sniffImage', () => {
  it('recognises JPEG, PNG and WebP by their bytes', () => {
    expect(sniffImage(JPEG)).toBe('image/jpeg');
    expect(sniffImage(PNG)).toBe('image/png');
    expect(sniffImage(WEBP)).toBe('image/webp');
  });

  it('refuses scriptable and unknown content', () => {
    expect(sniffImage(SVG)).toBeNull();
    expect(sniffImage(HTML)).toBeNull();
    expect(sniffImage(new Uint8Array(0))).toBeNull();
    expect(codeOf(() => inspectMedia(KIND_PHOTO, SVG))).toBe(ERROR.UNSUPPORTED_TYPE);
  });
});

describe('probeWav', () => {
  it('measures duration from the sample bytes', () => {
    expect(probeWav(makeWav(1)).durationMs).toBe(1000);
    expect(probeWav(makeWav(12.5)).durationMs).toBe(12_500);
    expect(probeWav(makeWav(MAX_AUDIO_SECONDS)).durationMs).toBe(AUDIO_MAX_MS);
  });

  it('accepts exactly 30 seconds and rejects one sample more', () => {
    expect(inspectMedia(KIND_AUDIO, makeWav(MAX_AUDIO_SECONDS))).toEqual({ contentType: 'audio/wav', durationMs: AUDIO_MAX_MS });
    expect(codeOf(() => inspectMedia(KIND_AUDIO, makeWav(MAX_AUDIO_SECONDS + ONE_SAMPLE_SECONDS)))).toBe(ERROR.TOO_LONG);
    expect(codeOf(() => inspectMedia(KIND_AUDIO, makeWav(0.5)))).toBe(ERROR.TOO_SHORT);
  });

  it('cannot be talked into a shorter duration by the header', () => {
    // 40 real seconds of samples, header claiming 10: trailing bytes are not allowed to hide
    const lying = makeWav(40, { declaredDataBytes: 10 * 32_000 });
    expect(codeOf(() => probeWav(lying))).toBe(ERROR.MALFORMED_MEDIA);
    // header claiming more than the file holds
    expect(codeOf(() => probeWav(makeWav(5, { declaredDataBytes: 60 * 32_000 })))).toBe(ERROR.MALFORMED_MEDIA);
    expect(codeOf(() => probeWav(makeWav(5, { trailingBytes: 64 })))).toBe(ERROR.MALFORMED_MEDIA);
  });

  it('rejects any encoding whose duration is not fixed by its size', () => {
    expect(codeOf(() => probeWav(makeWav(5, { sampleRate: 8000 })))).toBe(ERROR.UNSUPPORTED_TYPE);
    expect(codeOf(() => probeWav(makeWav(5, { channels: 2 })))).toBe(ERROR.UNSUPPORTED_TYPE);
    expect(codeOf(() => probeWav(makeWav(5, { format: 85 })))).toBe(ERROR.UNSUPPORTED_TYPE);
    expect(codeOf(() => probeWav(JPEG))).toBe(ERROR.UNSUPPORTED_TYPE);
    expect(codeOf(() => probeWav(makeWav(5).subarray(0, 40)))).toBe(ERROR.MALFORMED_MEDIA);
  });

  it('caps a voice answer by size alone, before parsing', () => {
    expect(codeOf(() => inspectMedia(KIND_AUDIO, new Uint8Array(MAX_BYTES[KIND_AUDIO] + 1)))).toBe(ERROR.TOO_LARGE);
  });
});

describe('probeMp4', () => {
  it('measures duration with the index at the end or the start of the file', () => {
    expect(probeMp4(makeMp4(12)).durationMs).toBe(12_000);
    expect(probeMp4(makeMp4(12, { moovFirst: true })).durationMs).toBe(12_000);
    expect(probeMp4(makeMp4(8, { brand: 'qt  ' })).durationMs).toBe(8000);
  });

  it('enforces the video ceiling', () => {
    expect(inspectMedia(KIND_VIDEO, makeMp4(MAX_VIDEO_SECONDS))).toEqual({ contentType: 'video/mp4', durationMs: VIDEO_MAX_MS });
    expect(codeOf(() => inspectMedia(KIND_VIDEO, makeMp4(MAX_VIDEO_SECONDS + 1)))).toBe(ERROR.TOO_LONG);
  });

  it('uses the sample table when every header understates the length', () => {
    const lying = makeMp4(120, { claimedSeconds: 5 });
    expect(probeMp4(lying).durationMs).toBe(120_000);
    expect(codeOf(() => inspectMedia(KIND_VIDEO, lying))).toBe(ERROR.TOO_LONG);
  });

  it('refuses files whose length cannot be established', () => {
    expect(codeOf(() => probeMp4(makeMp4(5, { fragmented: true })))).toBe(ERROR.UNSUPPORTED_TYPE);
    expect(codeOf(() => probeMp4(makeMp4(5, { audioOnly: true })))).toBe(ERROR.UNSUPPORTED_TYPE);
    expect(codeOf(() => probeMp4(makeMp4(5, { extraMovie: true })))).toBe(ERROR.MALFORMED_MEDIA);
    expect(codeOf(() => probeMp4(makeMp4(0)))).toBe(ERROR.UNSUPPORTED_TYPE);
    expect(codeOf(() => probeMp4(JPEG))).toBe(ERROR.UNSUPPORTED_TYPE);
    expect(codeOf(() => probeMp4(HTML))).toBe(ERROR.UNSUPPORTED_TYPE);
  });

  it('rejects truncated files instead of reading past the end', () => {
    const whole = makeMp4(5);
    for (const cut of [9, 40, whole.length - 30, whole.length - 1]) {
      expect(codeOf(() => probeMp4(whole.subarray(0, cut)))).toBe(ERROR.MALFORMED_MEDIA);
    }
  });
});
