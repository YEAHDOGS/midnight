// Reads uploaded bytes to decide what they are and how long they play. Nothing here trusts a
// Content-Type header, a file name or a client-reported duration. Pure functions over a Uint8Array,
// so the Worker, the demo store and the upload form all run the same checks.
import {
  AUDIO_BITS_PER_SAMPLE, AUDIO_BYTES_PER_SECOND, AUDIO_CHANNELS, AUDIO_MAX_MS, AUDIO_MIN_MS, AUDIO_SAMPLE_RATE,
  CONTENT_TYPE_JPEG, CONTENT_TYPE_MP4, CONTENT_TYPE_PNG, CONTENT_TYPE_WAV, CONTENT_TYPE_WEBP,
  KIND_AUDIO, KIND_PHOTO, KIND_VIDEO, MAX_BYTES, VIDEO_MAX_MS,
} from './limits.js';
import { ERROR, ProfileError } from './errors.js';

const STATUS_TOO_LARGE = 413;
const STATUS_UNSUPPORTED = 415;
const STATUS_UNPROCESSABLE = 422;
const MS_PER_SECOND = 1000;

const JPEG_MAGIC = [0xff, 0xd8, 0xff];
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const RIFF_TAG = 'RIFF';
const WEBP_TAG = 'WEBP';
const WAVE_TAG = 'WAVE';
const RIFF_FORM_OFFSET = 8;
const RIFF_FIRST_CHUNK_OFFSET = 12;
const RIFF_CHUNK_HEADER_BYTES = 8;
const WAV_FMT_CHUNK = 'fmt ';
const WAV_DATA_CHUNK = 'data';
const WAV_FMT_MIN_BYTES = 16;
const WAV_FORMAT_PCM = 1;
const WAV_MAX_CHUNKS = 16;
const WAV_BLOCK_ALIGN = AUDIO_CHANNELS * (AUDIO_BITS_PER_SAMPLE / 8);

const BOX_HEADER_BYTES = 8;
const BOX_LARGE_HEADER_BYTES = 16;
const BOX_SIZE_IS_LARGE = 1;
const BOX_SIZE_TO_END = 0;
/** Ceiling on boxes walked in one file, so a hostile file cannot burn Worker CPU. */
const MAX_BOXES = 4096;
const FULL_BOX_HEADER_BYTES = 4;
const HANDLER_TYPE_OFFSET = 8;
const HANDLER_VIDEO = 'vide';
const STTS_ENTRY_BYTES = 8;
const UNKNOWN_DURATION_32 = 0xffffffff;
const UNKNOWN_DURATION_64 = 0xffffffffffffffffn;

/** @param {number} status @param {string} code @param {string} message @returns {never} */
function reject(status, code, message) {
  throw new ProfileError(status, code, message);
}

/** @param {Uint8Array} bytes @param {number} offset @param {number} length */
function ascii(bytes, offset, length) {
  if (offset + length > bytes.length) return '';
  return String.fromCharCode(...bytes.subarray(offset, offset + length));
}

/** @param {Uint8Array} bytes @param {number[]} magic */
const startsWith = (bytes, magic) => magic.every((value, index) => bytes[index] === value);

/**
 * Image type from the leading bytes. SVG and anything else scriptable is never recognised.
 * @param {Uint8Array} bytes
 * @returns {string|null}
 */
export function sniffImage(bytes) {
  if (startsWith(bytes, JPEG_MAGIC)) return CONTENT_TYPE_JPEG;
  if (startsWith(bytes, PNG_MAGIC)) return CONTENT_TYPE_PNG;
  if (ascii(bytes, 0, RIFF_TAG.length) === RIFF_TAG && ascii(bytes, RIFF_FORM_OFFSET, WEBP_TAG.length) === WEBP_TAG) return CONTENT_TYPE_WEBP;
  return null;
}

/**
 * Accepts only canonical voice WAV (PCM, mono, 16-bit, AUDIO_SAMPLE_RATE) whose sample chunk runs to the
 * end of the file. In that format every second is a fixed number of bytes, so the duration is a fact
 * about the upload and not a claim inside it.
 * @param {Uint8Array} bytes
 * @returns {{durationMs: number}}
 */
export function probeWav(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (ascii(bytes, 0, RIFF_TAG.length) !== RIFF_TAG || ascii(bytes, RIFF_FORM_OFFSET, WAVE_TAG.length) !== WAVE_TAG) {
    reject(STATUS_UNSUPPORTED, ERROR.UNSUPPORTED_TYPE, 'Voice answers must be WAV recordings.');
  }
  let offset = RIFF_FIRST_CHUNK_OFFSET;
  let hasFormat = false;
  for (let chunk = 0; chunk < WAV_MAX_CHUNKS && offset + RIFF_CHUNK_HEADER_BYTES <= bytes.length; chunk += 1) {
    const id = ascii(bytes, offset, 4);
    const size = view.getUint32(offset + 4, true);
    const body = offset + RIFF_CHUNK_HEADER_BYTES;
    if (id === WAV_DATA_CHUNK) {
      if (!hasFormat) break;
      const available = bytes.length - body;
      // A declared size past the end plays to the end; a shorter one would hide trailing bytes. Allow neither.
      if (size > available || available - size > 1 || size % WAV_BLOCK_ALIGN !== 0) break;
      return { durationMs: Math.ceil((size / AUDIO_BYTES_PER_SECOND) * MS_PER_SECOND) };
    }
    if (id === WAV_FMT_CHUNK) {
      if (size < WAV_FMT_MIN_BYTES || body + WAV_FMT_MIN_BYTES > bytes.length) break;
      const isCanonical = view.getUint16(body, true) === WAV_FORMAT_PCM
        && view.getUint16(body + 2, true) === AUDIO_CHANNELS
        && view.getUint32(body + 4, true) === AUDIO_SAMPLE_RATE
        && view.getUint32(body + 8, true) === AUDIO_BYTES_PER_SECOND
        && view.getUint16(body + 12, true) === WAV_BLOCK_ALIGN
        && view.getUint16(body + 14, true) === AUDIO_BITS_PER_SAMPLE;
      if (!isCanonical) reject(STATUS_UNSUPPORTED, ERROR.UNSUPPORTED_TYPE, 'Voice answers must be 16 kHz mono 16-bit PCM WAV.');
      hasFormat = true;
    }
    offset = body + size + (size % 2);
  }
  return reject(STATUS_UNPROCESSABLE, ERROR.MALFORMED_MEDIA, 'This recording is damaged. Record it again.');
}

/**
 * @typedef {{type: string, start: number, end: number}} Box payload range of one ISO BMFF box
 */

/**
 * Lists the child boxes inside [start, end). Throws on a box that overruns its parent.
 * @param {Uint8Array} bytes @param {DataView} view @param {number} start @param {number} end
 * @param {{count: number}} budget shared across the whole file
 * @returns {Box[]}
 */
function readBoxes(bytes, view, start, end, budget) {
  const boxes = [];
  let offset = start;
  while (offset + BOX_HEADER_BYTES <= end) {
    budget.count += 1;
    if (budget.count > MAX_BOXES) reject(STATUS_UNPROCESSABLE, ERROR.MALFORMED_MEDIA, 'This video has an unusual structure and cannot be checked.');
    let size = view.getUint32(offset);
    let header = BOX_HEADER_BYTES;
    if (size === BOX_SIZE_IS_LARGE) {
      if (offset + BOX_LARGE_HEADER_BYTES > end) reject(STATUS_UNPROCESSABLE, ERROR.MALFORMED_MEDIA, 'This video file is damaged.');
      size = Number(view.getBigUint64(offset + BOX_HEADER_BYTES));
      header = BOX_LARGE_HEADER_BYTES;
    } else if (size === BOX_SIZE_TO_END) {
      size = end - offset;
    }
    if (size < header || offset + size > end) reject(STATUS_UNPROCESSABLE, ERROR.MALFORMED_MEDIA, 'This video file is damaged or incomplete.');
    boxes.push({ type: ascii(bytes, offset + 4, 4), start: offset + header, end: offset + size });
    offset += size;
  }
  return boxes;
}

/**
 * Reads timescale and duration from an mvhd or mdhd box (same layout), or the duration of a tkhd.
 * @param {DataView} view @param {Box} box @param {boolean} isTrackHeader
 * @returns {{timescale: number, duration: number}} duration in timescale units; tkhd has no timescale of its own (0)
 */
function readTimes(view, box, isTrackHeader) {
  const version = view.getUint8(box.start);
  const wide = version === 1;
  const stampBytes = wide ? 8 : 4;
  // version/flags, creation time, modification time, then timescale (or track id + reserved for tkhd)
  const afterStamps = box.start + FULL_BOX_HEADER_BYTES + stampBytes * 2;
  const durationOffset = afterStamps + (isTrackHeader ? 8 : 4);
  if (durationOffset + stampBytes > box.end) reject(STATUS_UNPROCESSABLE, ERROR.MALFORMED_MEDIA, 'This video file is damaged.');
  const timescale = isTrackHeader ? 0 : view.getUint32(afterStamps);
  const isUnknown = wide ? view.getBigUint64(durationOffset) === UNKNOWN_DURATION_64 : view.getUint32(durationOffset) === UNKNOWN_DURATION_32;
  if (isUnknown) reject(STATUS_UNPROCESSABLE, ERROR.MALFORMED_MEDIA, 'This video does not state its length and cannot be checked.');
  const duration = wide ? Number(view.getBigUint64(durationOffset)) : view.getUint32(durationOffset);
  return { timescale, duration };
}

/** Total of an stts table: the time the track's samples really cover. @param {DataView} view @param {Box} box */
function sumSampleDurations(view, box) {
  const entries = view.getUint32(box.start + FULL_BOX_HEADER_BYTES);
  const first = box.start + FULL_BOX_HEADER_BYTES + 4;
  if (first + entries * STTS_ENTRY_BYTES > box.end) reject(STATUS_UNPROCESSABLE, ERROR.MALFORMED_MEDIA, 'This video file is damaged.');
  let total = 0;
  for (let entry = 0; entry < entries; entry += 1) {
    const at = first + entry * STTS_ENTRY_BYTES;
    total += view.getUint32(at) * view.getUint32(at + 4);
  }
  return total;
}

/** @param {Box[]} boxes @param {string} type */
const findBox = (boxes, type) => boxes.find((box) => box.type === type);

/**
 * Measures an MP4 or QuickTime file from its own index. The result is the longest of: the movie header,
 * every track header, every media header and every track's sample table, so a file cannot understate
 * its length in one place. Fragmented files (the samples are indexed in later `moof` boxes) are refused
 * because their length is not knowable from the index.
 * @param {Uint8Array} bytes
 * @returns {{durationMs: number}}
 */
export function probeMp4(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const budget = { count: 0 };
  if (ascii(bytes, 4, 4) !== 'ftyp') reject(STATUS_UNSUPPORTED, ERROR.UNSUPPORTED_TYPE, 'Videos must be MP4 or MOV files.');
  const top = readBoxes(bytes, view, 0, bytes.length, budget);
  const movies = top.filter((box) => box.type === 'moov');
  if (movies.length !== 1) reject(STATUS_UNPROCESSABLE, ERROR.MALFORMED_MEDIA, 'This video is incomplete. Export it again and retry.');
  const movie = readBoxes(bytes, view, movies[0].start, movies[0].end, budget);
  if (findBox(top, 'moof') || findBox(movie, 'mvex')) {
    reject(STATUS_UNSUPPORTED, ERROR.UNSUPPORTED_TYPE, 'Streaming (fragmented) MP4 is not supported. Use a video saved by your camera or gallery.');
  }
  const movieHeader = findBox(movie, 'mvhd');
  if (!movieHeader) reject(STATUS_UNPROCESSABLE, ERROR.MALFORMED_MEDIA, 'This video file is damaged.');
  const movieTimes = readTimes(view, movieHeader, false);
  if (movieTimes.timescale === 0) reject(STATUS_UNPROCESSABLE, ERROR.MALFORMED_MEDIA, 'This video file is damaged.');

  let seconds = movieTimes.duration / movieTimes.timescale;
  let hasPicture = false;
  for (const track of movie.filter((box) => box.type === 'trak')) {
    const trackBoxes = readBoxes(bytes, view, track.start, track.end, budget);
    const trackHeader = findBox(trackBoxes, 'tkhd');
    const media = findBox(trackBoxes, 'mdia');
    if (!trackHeader || !media) reject(STATUS_UNPROCESSABLE, ERROR.MALFORMED_MEDIA, 'This video file is damaged.');
    const mediaBoxes = readBoxes(bytes, view, media.start, media.end, budget);
    const mediaHeader = findBox(mediaBoxes, 'mdhd');
    const handler = findBox(mediaBoxes, 'hdlr');
    const info = findBox(mediaBoxes, 'minf');
    if (!mediaHeader || !handler || !info) reject(STATUS_UNPROCESSABLE, ERROR.MALFORMED_MEDIA, 'This video file is damaged.');
    const sampleTable = findBox(readBoxes(bytes, view, info.start, info.end, budget), 'stbl');
    const timing = sampleTable && findBox(readBoxes(bytes, view, sampleTable.start, sampleTable.end, budget), 'stts');
    if (!timing) reject(STATUS_UNPROCESSABLE, ERROR.MALFORMED_MEDIA, 'This video file is damaged.');
    const mediaTimes = readTimes(view, mediaHeader, false);
    if (mediaTimes.timescale === 0) reject(STATUS_UNPROCESSABLE, ERROR.MALFORMED_MEDIA, 'This video file is damaged.');
    const sampleUnits = sumSampleDurations(view, timing);
    seconds = Math.max(
      seconds,
      readTimes(view, trackHeader, true).duration / movieTimes.timescale,
      mediaTimes.duration / mediaTimes.timescale,
      sampleUnits / mediaTimes.timescale,
    );
    if (ascii(bytes, handler.start + HANDLER_TYPE_OFFSET, 4) === HANDLER_VIDEO && sampleUnits > 0) hasPicture = true;
  }
  if (!hasPicture) reject(STATUS_UNSUPPORTED, ERROR.UNSUPPORTED_TYPE, 'This file has no video track.');
  if (!(seconds > 0)) reject(STATUS_UNPROCESSABLE, ERROR.MALFORMED_MEDIA, 'This video is empty.');
  return { durationMs: Math.ceil(seconds * MS_PER_SECOND) };
}

/**
 * The single gate every upload passes: size, real type, real duration.
 * @param {'photo'|'video'|'audio'} kind
 * @param {Uint8Array} bytes
 * @returns {{contentType: string, durationMs: number|null}} what to store and serve, never what the client claimed
 */
export function inspectMedia(kind, bytes) {
  if (bytes.length === 0) reject(400, ERROR.EMPTY_BODY, 'The upload was empty.');
  if (bytes.length > MAX_BYTES[kind]) reject(STATUS_TOO_LARGE, ERROR.TOO_LARGE, 'This file is too large.');
  if (kind === KIND_PHOTO) {
    const contentType = sniffImage(bytes);
    if (!contentType) reject(STATUS_UNSUPPORTED, ERROR.UNSUPPORTED_TYPE, 'Photos must be JPEG, PNG or WebP images.');
    return { contentType, durationMs: null };
  }
  if (kind === KIND_VIDEO) {
    const { durationMs } = probeMp4(bytes);
    if (durationMs > VIDEO_MAX_MS) reject(STATUS_UNPROCESSABLE, ERROR.TOO_LONG, `Videos can be up to ${VIDEO_MAX_MS / MS_PER_SECOND} seconds long.`);
    // QuickTime files are served as MP4 too: same container family, and browsers refuse video/quicktime
    return { contentType: CONTENT_TYPE_MP4, durationMs };
  }
  if (kind !== KIND_AUDIO) reject(404, ERROR.NOT_FOUND, 'Unknown media kind.');
  const { durationMs } = probeWav(bytes);
  if (durationMs > AUDIO_MAX_MS) reject(STATUS_UNPROCESSABLE, ERROR.TOO_LONG, `Voice answers can be up to ${AUDIO_MAX_MS / MS_PER_SECOND} seconds long.`);
  if (durationMs < AUDIO_MIN_MS) reject(STATUS_UNPROCESSABLE, ERROR.TOO_SHORT, 'That answer was too short. Hold on a little longer.');
  return { contentType: CONTENT_TYPE_WAV, durationMs };
}
