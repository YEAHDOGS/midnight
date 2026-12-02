// Voice answer recorder: microphone permission, a hard 30 second stop, and conversion to the WAV the
// profile API accepts. A small state machine with no UI; AudioSlot.svelte renders it.
import { AUDIO_MAX_MS, AUDIO_MIN_MS, CONTENT_TYPE_WAV } from './shared/limits.js';
import { toVoiceWav } from './wav.js';

export const RECORDER_STATE = { IDLE: 'idle', REQUESTING: 'requesting', RECORDING: 'recording', PROCESSING: 'processing', READY: 'ready', ERROR: 'error' };
/** Keys into strings.json `recorderErrors`. */
export const RECORDER_ERROR = { UNSUPPORTED: 'unsupported', INSECURE: 'insecure', DENIED: 'denied', NO_MICROPHONE: 'noMicrophone', BUSY: 'busy', TOO_SHORT: 'tooShort', FAILED: 'failed' };

const TICK_MS = 100;
const MS_PER_SECOND = 1000;
// One mono voice track; the browser's own cleanup makes phone recordings usable in a noisy room
const AUDIO_CONSTRAINTS = { audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } };
const DOM_ERROR_TO_REASON = {
  NotAllowedError: RECORDER_ERROR.DENIED,
  SecurityError: RECORDER_ERROR.DENIED,
  NotFoundError: RECORDER_ERROR.NO_MICROPHONE,
  OverconstrainedError: RECORDER_ERROR.NO_MICROPHONE,
  NotReadableError: RECORDER_ERROR.BUSY,
  AbortError: RECORDER_ERROR.BUSY,
};

/**
 * @typedef {object} RecorderSnapshot
 * @property {string} state one of RECORDER_STATE
 * @property {number} elapsedMs time recorded so far, or the length of the finished take
 * @property {string|null} error one of RECORDER_ERROR when state is 'error'
 * @property {Blob|null} blob the finished WAV when state is 'ready'
 */

/** Why recording cannot start on this device, or null when it can. */
export function recordingBlocker() {
  if (typeof window === 'undefined') return RECORDER_ERROR.UNSUPPORTED;
  // Browsers hide the microphone API outside HTTPS and localhost
  if (!window.isSecureContext) return RECORDER_ERROR.INSECURE;
  const hasApis = navigator.mediaDevices?.getUserMedia && window.MediaRecorder && (window.AudioContext || window.webkitAudioContext);
  return hasApis ? null : RECORDER_ERROR.UNSUPPORTED;
}

export class AnswerRecorder {
  /** @param {(snapshot: RecorderSnapshot) => void} onChange called on every state change and timer tick */
  constructor(onChange) {
    this.onChange = onChange;
    /** @type {RecorderSnapshot} */
    this.snapshot = { state: RECORDER_STATE.IDLE, elapsedMs: 0, error: null, blob: null };
    /** @type {MediaStream|null} */
    this.stream = null;
    /** @type {MediaRecorder|null} */
    this.recorder = null;
    /** @type {Blob[]} */
    this.chunks = [];
    this.startedAt = 0;
    this.timer = 0;
    // Bumped by every start and cancel, so a late permission answer or decode cannot revive an old take
    this.take = 0;
  }

  /** @param {Partial<RecorderSnapshot>} change */
  set(change) {
    this.snapshot = { ...this.snapshot, ...change };
    this.onChange(this.snapshot);
  }

  /** @param {string} error */
  fail(error) {
    this.release();
    this.set({ state: RECORDER_STATE.ERROR, error, blob: null });
  }

  /** Stops the microphone and the timer. The browser's recording indicator goes off here. */
  release() {
    clearInterval(this.timer);
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    this.recorder = null;
  }

  /** Asks for the microphone and starts a take. Must be called from a tap or key press. */
  async start() {
    const { state } = this.snapshot;
    if (state === RECORDER_STATE.REQUESTING || state === RECORDER_STATE.RECORDING || state === RECORDER_STATE.PROCESSING) return;
    const blocker = recordingBlocker();
    if (blocker) return this.fail(blocker);
    const take = ++this.take;
    this.set({ state: RECORDER_STATE.REQUESTING, elapsedMs: 0, error: null, blob: null });
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia(AUDIO_CONSTRAINTS);
    } catch (error) {
      if (take === this.take) this.fail(DOM_ERROR_TO_REASON[/** @type {DOMException} */ (error).name] ?? RECORDER_ERROR.FAILED);
      return;
    }
    if (take !== this.take) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    this.stream = stream;
    this.chunks = [];
    try {
      this.recorder = new MediaRecorder(stream);
    } catch {
      return this.fail(RECORDER_ERROR.UNSUPPORTED);
    }
    this.recorder.ondataavailable = (event) => {
      if (event.data.size > 0) this.chunks.push(event.data);
    };
    this.recorder.onerror = () => this.fail(RECORDER_ERROR.FAILED);
    this.recorder.onstop = () => this.finish(take);
    // A pulled headset or a revoked permission ends the take with whatever was captured
    stream.getAudioTracks()[0]?.addEventListener('ended', () => this.stop());
    this.recorder.start();
    this.startedAt = performance.now();
    this.set({ state: RECORDER_STATE.RECORDING });
    this.timer = setInterval(() => {
      const elapsedMs = Math.min(performance.now() - this.startedAt, AUDIO_MAX_MS);
      this.set({ elapsedMs });
      if (elapsedMs >= AUDIO_MAX_MS) this.stop();
    }, TICK_MS);
  }

  /** Ends the take and starts converting it. */
  stop() {
    if (this.snapshot.state !== RECORDER_STATE.RECORDING || !this.recorder) return;
    clearInterval(this.timer);
    this.set({ state: RECORDER_STATE.PROCESSING });
    if (this.recorder.state !== 'inactive') this.recorder.stop();
  }

  /** Decodes what the browser recorded and re-encodes it as a voice WAV. @param {number} take */
  async finish(take) {
    const recorded = new Blob(this.chunks, { type: this.recorder?.mimeType || this.chunks[0]?.type });
    this.release();
    if (take !== this.take) return;
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    const context = new AudioContextClass();
    try {
      const audio = await context.decodeAudioData(await recorded.arrayBuffer());
      const channels = Array.from({ length: audio.numberOfChannels }, (_, index) => audio.getChannelData(index));
      const wav = toVoiceWav(channels, audio.sampleRate);
      if (take !== this.take) return;
      const elapsedMs = Math.min(Math.round(audio.duration * MS_PER_SECOND), AUDIO_MAX_MS);
      if (elapsedMs < AUDIO_MIN_MS) return this.fail(RECORDER_ERROR.TOO_SHORT);
      this.set({ state: RECORDER_STATE.READY, elapsedMs, blob: new Blob([wav], { type: CONTENT_TYPE_WAV }) });
    } catch {
      if (take === this.take) this.fail(this.chunks.length === 0 ? RECORDER_ERROR.TOO_SHORT : RECORDER_ERROR.FAILED);
    } finally {
      context.close();
    }
  }

  /** Drops the current take, whatever stage it is in, and returns to idle. */
  cancel() {
    this.take += 1;
    if (this.recorder && this.recorder.state !== 'inactive') this.recorder.stop();
    this.release();
    this.set({ state: RECORDER_STATE.IDLE, elapsedMs: 0, error: null, blob: null });
  }

  /** Call when the owning component goes away. */
  destroy() {
    this.take += 1;
    this.onChange = () => {};
    if (this.recorder && this.recorder.state !== 'inactive') this.recorder.stop();
    this.release();
  }
}
