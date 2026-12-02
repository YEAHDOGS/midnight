// Profile limits, shared by the Worker (api/profile/handler.js), the demo store and the Svelte UI. They live
// under src/ because the dev server proxies every /api/* URL to the Worker, so the browser cannot import from api/.
// The slot and duration ceilings are repeated as CHECK constraints in api/migrations/*_profiles.sql,
// which is what makes them hold under concurrent writes. Change both together.

export const KIND_PHOTO = 'photo';
export const KIND_VIDEO = 'video';
export const KIND_AUDIO = 'audio';
export const MEDIA_KINDS = [KIND_PHOTO, KIND_VIDEO, KIND_AUDIO];

/** How many of each kind a profile holds. A slot index is 0 .. count-1. */
export const SLOT_COUNTS = { [KIND_PHOTO]: 6, [KIND_VIDEO]: 2, [KIND_AUDIO]: 2 };

/** Voice answers are stored as canonical PCM WAV so their length can be proven from the byte count. */
export const AUDIO_SAMPLE_RATE = 16_000;
export const AUDIO_CHANNELS = 1;
export const AUDIO_BITS_PER_SAMPLE = 16;
export const AUDIO_BYTES_PER_SECOND = AUDIO_SAMPLE_RATE * AUDIO_CHANNELS * (AUDIO_BITS_PER_SAMPLE / 8);
export const AUDIO_MAX_MS = 30_000;
export const AUDIO_MIN_MS = 1_000;
export const VIDEO_MAX_MS = 30_000;
export const MAX_DURATION_MS = { [KIND_VIDEO]: VIDEO_MAX_MS, [KIND_AUDIO]: AUDIO_MAX_MS };

const BYTES_PER_MB = 1024 * 1024;
/** Room for the RIFF header and any chunks a WAV carries before its samples. */
const WAV_HEADER_ALLOWANCE = 4096;
export const MAX_BYTES = {
  [KIND_PHOTO]: 8 * BYTES_PER_MB,
  [KIND_VIDEO]: 32 * BYTES_PER_MB,
  [KIND_AUDIO]: (AUDIO_MAX_MS / 1000) * AUDIO_BYTES_PER_SECOND + WAV_HEADER_ALLOWANCE,
};

export const NAME_MAX_LENGTH = 40;
export const BIO_MAX_LENGTH = 500;
export const MAX_INTERESTS = 10;
export const INTEREST_MAX_LENGTH = 24;

/** Uploads one account may start per window, counted in D1 before a body is read. */
export const UPLOADS_PER_WINDOW = 60;
export const UPLOAD_WINDOW_MS = 60 * 60 * 1000;

export const CONTENT_TYPE_JPEG = 'image/jpeg';
export const CONTENT_TYPE_PNG = 'image/png';
export const CONTENT_TYPE_WEBP = 'image/webp';
export const CONTENT_TYPE_MP4 = 'video/mp4';
export const CONTENT_TYPE_WAV = 'audio/wav';

/** What the file pickers offer. The server never trusts these; it reads the bytes. */
export const ACCEPT = {
  [KIND_PHOTO]: [CONTENT_TYPE_JPEG, CONTENT_TYPE_PNG, CONTENT_TYPE_WEBP].join(','),
  [KIND_VIDEO]: [CONTENT_TYPE_MP4, 'video/quicktime'].join(','),
};
