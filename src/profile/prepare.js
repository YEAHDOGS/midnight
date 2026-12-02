// Prepares a picked file for upload. Photos are decoded, scaled down and re-encoded as JPEG, which also
// drops EXIF, so a phone photo's GPS position never leaves the device. Videos are checked here with the
// server's own rules, so a clip that would be refused is refused before it is uploaded.
import { CONTENT_TYPE_JPEG, KIND_PHOTO, MAX_BYTES } from './shared/limits.js';
import { ERROR, ProfileError } from './shared/errors.js';
import { inspectMedia } from './shared/media-probe.js';

const MAX_EDGE_PX = 1600;
const JPEG_QUALITY = 0.86;
const STATUS_UNSUPPORTED = 415;
const STATUS_TOO_LARGE = 413;

/**
 * @param {Blob} file an image the person picked
 * @returns {Promise<Blob>} a JPEG no longer than MAX_EDGE_PX on its long side
 */
export async function preparePhoto(file) {
  const unreadable = new ProfileError(STATUS_UNSUPPORTED, ERROR.UNSUPPORTED_TYPE, 'That file could not be read as a photo. Try a JPEG, PNG or WebP image.');
  const source = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = source;
    // decode() rejects for anything that is not a real image; the element applies EXIF rotation itself
    await image.decode().catch(() => { throw unreadable; });
    const scale = Math.min(1, MAX_EDGE_PX / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) throw unreadable;
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, CONTENT_TYPE_JPEG, JPEG_QUALITY));
    if (!blob) throw unreadable;
    return blob;
  } finally {
    URL.revokeObjectURL(source);
  }
}

/**
 * @param {'photo'|'video'} kind
 * @param {Blob} file what the person picked
 * @returns {Promise<Blob>} what to upload; throws a ProfileError with a displayable message
 */
export async function prepareUpload(kind, file) {
  if (kind === KIND_PHOTO) return preparePhoto(file);
  if (file.size > MAX_BYTES[kind]) throw new ProfileError(STATUS_TOO_LARGE, ERROR.TOO_LARGE, 'This file is too large.');
  inspectMedia(kind, new Uint8Array(await file.arrayBuffer()));
  return file;
}
