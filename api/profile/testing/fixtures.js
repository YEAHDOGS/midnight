// Builders for small, structurally real media files used by the profile tests.
import { AUDIO_BITS_PER_SAMPLE, AUDIO_BYTES_PER_SECOND, AUDIO_CHANNELS, AUDIO_SAMPLE_RATE } from '../../../src/profile/shared/limits.js';

const WAV_HEADER_BYTES = 44;
const WAV_FORMAT_PCM = 1;
const MOVIE_TIMESCALE = 1000;
const MEDIA_TIMESCALE = 30_000;
const FRAME_UNITS = 1000;

export const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0xff, 0xd9]);
export const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
export const WEBP = new TextEncoder().encode('RIFF\x10\x00\x00\x00WEBPVP8 ');
export const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
export const HTML = new TextEncoder().encode('<!doctype html><script>alert(1)</script>');

/** @param {string} text */
const tag = (text) => new TextEncoder().encode(text);

/** @param {...(Uint8Array|number[])} parts */
function concat(...parts) {
  const bytes = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}

/** @param {number} value */
const u32 = (value) => [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];

/**
 * A canonical voice WAV of the given length, with options to break it in specific ways.
 * @param {number} seconds
 * @param {{sampleRate?: number, channels?: number, format?: number, declaredDataBytes?: number, trailingBytes?: number}} [options]
 */
export function makeWav(seconds, options = {}) {
  const { sampleRate = AUDIO_SAMPLE_RATE, channels = AUDIO_CHANNELS, format = WAV_FORMAT_PCM, trailingBytes = 0 } = options;
  const dataBytes = Math.round(seconds * AUDIO_BYTES_PER_SECOND);
  const bytes = new Uint8Array(WAV_HEADER_BYTES + dataBytes + trailingBytes);
  const view = new DataView(bytes.buffer);
  bytes.set(tag('RIFF'), 0);
  view.setUint32(4, bytes.length - 8, true);
  bytes.set(tag('WAVE'), 8);
  bytes.set(tag('fmt '), 12);
  view.setUint32(16, 16, true);
  view.setUint16(20, format, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * (AUDIO_BITS_PER_SAMPLE / 8), true);
  view.setUint16(32, channels * (AUDIO_BITS_PER_SAMPLE / 8), true);
  view.setUint16(34, AUDIO_BITS_PER_SAMPLE, true);
  bytes.set(tag('data'), 36);
  view.setUint32(40, options.declaredDataBytes ?? dataBytes, true);
  return bytes;
}

/** @param {string} type @param {...(Uint8Array|number[])} payload */
function box(type, ...payload) {
  const body = concat(...payload);
  return concat(u32(body.length + 8), tag(type), body);
}

/** mvhd or mdhd, version 0. @param {string} type @param {number} timescale @param {number} duration */
const timeHeader = (type, timescale, duration) => box(type, u32(0), u32(0), u32(0), u32(timescale), u32(duration));

/**
 * One track whose sample table really covers `seconds`, with headers that can be made to claim less.
 * @param {string} handler 'vide' or 'soun'
 * @param {number} seconds true length of the samples
 * @param {number} headerSeconds what tkhd and mdhd claim
 */
function track(handler, seconds, headerSeconds) {
  const frames = Math.round((seconds * MEDIA_TIMESCALE) / FRAME_UNITS);
  return box('trak',
    box('tkhd', u32(0), u32(0), u32(0), u32(1), u32(0), u32(Math.round(headerSeconds * MOVIE_TIMESCALE))),
    box('mdia',
      timeHeader('mdhd', MEDIA_TIMESCALE, Math.round(headerSeconds * MEDIA_TIMESCALE)),
      box('hdlr', u32(0), u32(0), tag(handler), u32(0), u32(0), u32(0), [0]),
      box('minf', box('stbl', box('stts', u32(0), u32(1), u32(frames), u32(FRAME_UNITS))))));
}

/**
 * A minimal but structurally valid MP4.
 * @param {number} seconds true length of the picture track
 * @param {{claimedSeconds?: number, fragmented?: boolean, audioOnly?: boolean, moovFirst?: boolean, brand?: string, extraMovie?: boolean, padBytes?: number}} [options]
 *   claimedSeconds: what every header says, while the sample table still covers `seconds`
 */
export function makeMp4(seconds, options = {}) {
  const { claimedSeconds = seconds, fragmented = false, audioOnly = false, moovFirst = false, brand = 'isom', extraMovie = false, padBytes = 64 } = options;
  const movie = box('moov',
    timeHeader('mvhd', MOVIE_TIMESCALE, Math.round(claimedSeconds * MOVIE_TIMESCALE)),
    track(audioOnly ? 'soun' : 'vide', seconds, claimedSeconds),
    fragmented ? box('mvex', box('trex', u32(0), u32(1), u32(1), u32(0), u32(0), u32(0))) : []);
  const fileType = box('ftyp', tag(brand), u32(0), tag(brand));
  const data = box('mdat', new Uint8Array(padBytes));
  const tail = extraMovie ? [movie] : [];
  return moovFirst ? concat(fileType, movie, data, ...tail) : concat(fileType, data, movie, ...tail);
}
