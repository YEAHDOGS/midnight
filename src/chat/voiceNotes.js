import { MAX_VOICE_CHUNKS, MAX_VOICE_SECONDS, VOICE_CHUNK_CHARS, VOICE_PEAK_COUNT } from './protocol.js'

// Recording formats in order of preference; Safari only offers audio/mp4.
const RECORDER_MIME_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']
const RECORDER_BITS_PER_SECOND = 24000
const LEVEL_SAMPLE_MS = 80
const ANALYSER_FFT_SIZE = 256
const BYTE_MIDPOINT = 128
const PEAK_MAX = 100
/** Quiet speech barely moves the meter, so levels are boosted before they are drawn. */
const LEVEL_GAIN = 3
const SAFE_AUDIO_MIME = /^audio\/[\w.+-]+(;\s*codecs=[\w.,"' -]+)?$/i
const FALLBACK_MIME = 'audio/webm'
const MS_PER_SECOND = 1000
const MIN_RECORDING_SECONDS = 0.4

/** @returns {boolean} whether this browser can record voice notes */
export function canRecordVoice() {
  return Boolean(navigator.mediaDevices?.getUserMedia && globalThis.MediaRecorder)
}

/**
 * Squeezes a list of levels into a fixed number of 0-100 bars for the waveform.
 * @param {number[]} levels
 * @returns {number[]}
 */
export function toPeaks(levels) {
  if (!levels.length) return Array(VOICE_PEAK_COUNT).fill(0)
  return Array.from({ length: VOICE_PEAK_COUNT }, (_, bar) => {
    const start = Math.floor((bar * levels.length) / VOICE_PEAK_COUNT)
    const end = Math.max(start + 1, Math.floor(((bar + 1) * levels.length) / VOICE_PEAK_COUNT))
    return Math.round(Math.max(...levels.slice(start, end)))
  })
}

/** Records one voice note from the microphone and measures its loudness while it runs. */
export class VoiceRecorder {
  /** @param {{ onLevel?: (level: number, seconds: number) => void, onLimit?: () => void }} [handlers] */
  constructor(handlers = {}) {
    this.handlers = handlers
    this.levels = []
    this.chunks = []
    this.startedAt = 0
  }

  /** Asks for the microphone and starts recording. Rejects when permission is refused. */
  async start() {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    const mimeType = RECORDER_MIME_TYPES.find((type) => MediaRecorder.isTypeSupported(type))
    this.recorder = new MediaRecorder(this.stream, { mimeType, audioBitsPerSecond: RECORDER_BITS_PER_SECOND })
    this.recorder.ondataavailable = (event) => event.data.size && this.chunks.push(event.data)
    this.recorder.start()
    this.startedAt = performance.now()
    this.#startMeter()
  }

  #startMeter() {
    const AudioContextClass = globalThis.AudioContext || globalThis.webkitAudioContext
    if (AudioContextClass) {
      this.audioContext = new AudioContextClass()
      this.analyser = this.audioContext.createAnalyser()
      this.analyser.fftSize = ANALYSER_FFT_SIZE
      this.audioContext.createMediaStreamSource(this.stream).connect(this.analyser)
    }
    const samples = new Uint8Array(ANALYSER_FFT_SIZE)
    this.meterTimer = setInterval(() => {
      const seconds = (performance.now() - this.startedAt) / MS_PER_SECOND
      let level = 0
      if (this.analyser) {
        this.analyser.getByteTimeDomainData(samples)
        const loudest = samples.reduce((max, sample) => Math.max(max, Math.abs(sample - BYTE_MIDPOINT)), 0)
        level = Math.min(PEAK_MAX, (loudest / BYTE_MIDPOINT) * PEAK_MAX * LEVEL_GAIN)
      }
      this.levels.push(level)
      this.handlers.onLevel?.(level, seconds)
      if (seconds >= MAX_VOICE_SECONDS) this.handlers.onLimit?.()
    }, LEVEL_SAMPLE_MS)
  }

  /**
   * Stops recording and returns the note, or null when it was too short to be worth sending.
   * @returns {Promise<{ blob: Blob, mime: string, duration: number, peaks: number[] } | null>}
   */
  async stop() {
    const recorder = this.recorder
    if (!recorder || recorder.state === 'inactive') {
      this.#release()
      return null
    }
    const duration = (performance.now() - this.startedAt) / MS_PER_SECOND
    await new Promise((resolve) => {
      recorder.onstop = resolve
      recorder.stop()
    })
    const mime = recorder.mimeType || FALLBACK_MIME
    const blob = new Blob(this.chunks, { type: mime })
    const peaks = toPeaks(this.levels)
    this.#release()
    if (duration < MIN_RECORDING_SECONDS || !blob.size) return null
    return { blob, mime, duration, peaks }
  }

  /** Throws the recording away and frees the microphone. */
  cancel() {
    if (this.recorder && this.recorder.state !== 'inactive') {
      this.recorder.onstop = null
      this.recorder.stop()
    }
    this.#release()
  }

  #release() {
    clearInterval(this.meterTimer)
    this.stream?.getTracks().forEach((track) => track.stop())
    this.audioContext?.close().catch(() => {})
    this.stream = this.recorder = this.audioContext = this.analyser = undefined
    this.chunks = []
    this.levels = []
  }
}

/**
 * Splits a recording into base64 text chunks that fit in relay messages.
 * @param {Blob} blob
 * @returns {Promise<string[]>}
 */
export async function blobToChunks(blob) {
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1)
  const chunks = []
  for (let offset = 0; offset < base64.length; offset += VOICE_CHUNK_CHARS) {
    chunks.push(base64.slice(offset, offset + VOICE_CHUNK_CHARS))
  }
  return chunks
}

/** Rebuilds incoming recordings from their chunks, ignoring anything malformed or oversized. */
export class VoiceAssembler {
  /** @type {Map<string, { parts: string[], received: number }>} */
  #pending = new Map()

  /**
   * Feeds one `voice-note` payload. Returns the finished note once every chunk has arrived.
   * @param {any} payload
   * @returns {{ id: string, blob: Blob, duration: number, peaks: number[] } | null}
   */
  accept(payload) {
    const { id, mime, index, total, data } = payload ?? {}
    const valid =
      typeof id === 'string' &&
      typeof data === 'string' &&
      data.length <= VOICE_CHUNK_CHARS &&
      Number.isInteger(total) &&
      Number.isInteger(index) &&
      total > 0 &&
      total <= MAX_VOICE_CHUNKS &&
      index >= 0 &&
      index < total
    if (!valid) return null

    const entry = this.#pending.get(id) ?? { parts: Array(total).fill(null), received: 0 }
    if (entry.parts.length !== total || entry.parts[index] !== null) return null
    entry.parts[index] = data
    entry.received += 1
    this.#pending.set(id, entry)
    if (entry.received < total) return null

    this.#pending.delete(id)
    let bytes
    try {
      bytes = Uint8Array.from(atob(entry.parts.join('')), (char) => char.charCodeAt(0))
    } catch {
      return null
    }
    // Only audio types are allowed through, so a hostile peer can't hand us an HTML or script blob.
    const type = typeof mime === 'string' && SAFE_AUDIO_MIME.test(mime) ? mime : FALLBACK_MIME
    const duration = Math.min(Math.max(Number(payload.duration) || 0, 0), MAX_VOICE_SECONDS + 1)
    const peaks = Array.isArray(payload.peaks)
      ? payload.peaks.slice(0, VOICE_PEAK_COUNT).map((peak) => Math.min(Math.max(Number(peak) || 0, 0), PEAK_MAX))
      : []
    return { id, blob: new Blob([bytes], { type }), duration, peaks: toPeaks(peaks) }
  }

  clear() {
    this.#pending.clear()
  }
}
