// Turns decoded microphone audio into the one format the profile API stores: 16 kHz mono 16-bit PCM WAV.
// In that format the length of a recording is fixed by its size, which is how the server can enforce
// the 30 second limit without trusting the client. Pure functions, no browser APIs.
import { AUDIO_BITS_PER_SAMPLE, AUDIO_BYTES_PER_SECOND, AUDIO_CHANNELS, AUDIO_MAX_MS, AUDIO_SAMPLE_RATE } from './shared/limits.js';

const WAV_HEADER_BYTES = 44;
const WAV_FMT_BYTES = 16;
const WAV_FORMAT_PCM = 1;
const PCM_MAX = 0x7fff;
const MS_PER_SECOND = 1000;
const MAX_SAMPLES = (AUDIO_MAX_MS / MS_PER_SECOND) * AUDIO_SAMPLE_RATE;

/**
 * Averages any number of channels into one.
 * @param {Float32Array[]} channels equal-length channel data
 * @returns {Float32Array}
 */
export function mixToMono(channels) {
  if (channels.length === 1) return channels[0];
  const mono = new Float32Array(channels[0]?.length ?? 0);
  for (const channel of channels) {
    for (let index = 0; index < mono.length; index += 1) mono[index] += channel[index] / channels.length;
  }
  return mono;
}

/**
 * Resamples by averaging each output sample's span of input (a box filter, which also tames aliasing
 * when going down from 44.1/48 kHz) and by linear interpolation when going up.
 * @param {Float32Array} samples @param {number} fromRate @param {number} toRate
 * @returns {Float32Array}
 */
export function resample(samples, fromRate, toRate) {
  if (fromRate === toRate) return samples;
  const ratio = fromRate / toRate;
  const output = new Float32Array(Math.floor(samples.length / ratio));
  for (let index = 0; index < output.length; index += 1) {
    const start = index * ratio;
    if (ratio <= 1) {
      const left = Math.floor(start);
      const right = Math.min(left + 1, samples.length - 1);
      output[index] = samples[left] + (samples[right] - samples[left]) * (start - left);
      continue;
    }
    const first = Math.floor(start);
    const last = Math.min(Math.ceil(start + ratio), samples.length);
    let sum = 0;
    for (let source = first; source < last; source += 1) sum += samples[source];
    output[index] = sum / (last - first);
  }
  return output;
}

/**
 * Encodes mono float samples at AUDIO_SAMPLE_RATE as canonical WAV, cut at the 30 second limit.
 * @param {Float32Array} samples values in -1..1
 * @returns {Uint8Array}
 */
export function encodeWav(samples) {
  const count = Math.min(samples.length, MAX_SAMPLES);
  const dataBytes = count * (AUDIO_BITS_PER_SAMPLE / 8);
  const bytes = new Uint8Array(WAV_HEADER_BYTES + dataBytes);
  const view = new DataView(bytes.buffer);
  const tag = (offset, text) => bytes.set(Array.from(text, (character) => character.charCodeAt(0)), offset);
  tag(0, 'RIFF');
  view.setUint32(4, bytes.length - 8, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  view.setUint32(16, WAV_FMT_BYTES, true);
  view.setUint16(20, WAV_FORMAT_PCM, true);
  view.setUint16(22, AUDIO_CHANNELS, true);
  view.setUint32(24, AUDIO_SAMPLE_RATE, true);
  view.setUint32(28, AUDIO_BYTES_PER_SECOND, true);
  view.setUint16(32, AUDIO_CHANNELS * (AUDIO_BITS_PER_SAMPLE / 8), true);
  view.setUint16(34, AUDIO_BITS_PER_SAMPLE, true);
  tag(36, 'data');
  view.setUint32(40, dataBytes, true);
  for (let index = 0; index < count; index += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[index]));
    view.setInt16(WAV_HEADER_BYTES + index * 2, Math.round(clamped * PCM_MAX), true);
  }
  return bytes;
}

/**
 * The whole conversion: decoded channels at any rate in, storable voice answer out.
 * @param {Float32Array[]} channels @param {number} sampleRate
 * @returns {Uint8Array}
 */
export function toVoiceWav(channels, sampleRate) {
  return encodeWav(resample(mixToMono(channels), sampleRate, AUDIO_SAMPLE_RATE));
}
