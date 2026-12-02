import script from './demo-script.json'
import { MSG, VOICE_CHUNK_CHARS, createId } from './protocol.js'
import { blobToChunks, toPeaks } from './voiceNotes.js'

// Timings that make the simulated partner feel like a person rather than an echo.
const GREETING_DELAY_MS = 900
const READ_DELAY_MS = 600
const TYPING_BASE_MS = 700
const TYPING_PER_CHAR_MS = 28
const TYPING_MAX_MS = 2600
const BETWEEN_LINES_MS = 500
const CALL_ANSWER_DELAY_MS = 1400
const CAMERA_REACT_DELAY_MS = 900
const VOICE_REPLY_DELAY_MS = 1200

// Synthesised voice note: a short hummed phrase written straight into a WAV file.
const WAV_SAMPLE_RATE = 8000
const WAV_HEADER_BYTES = 44
const WAV_BYTES_PER_SAMPLE = 2
const WAV_BITS_PER_SAMPLE = 16
const WAV_PCM_FORMAT = 1
const WAV_FMT_CHUNK_BYTES = 16
const WAV_MAX_AMPLITUDE = 0x7fff
const HUM_NOTES_HZ = [196, 247, 294, 262, 220, 196]
const HUM_NOTE_SECONDS = 0.42
const HUM_VOLUME = 0.45
const HUM_VIBRATO_HZ = 5
const HUM_VIBRATO_DEPTH = 0.012
const PEAK_MAX = 100
const PEAK_WINDOW = 200

// Synthesised camera: a canvas the partner "broadcasts" during demo calls.
const CANVAS_WIDTH = 320
const CANVAS_HEIGHT = 240
const CANVAS_FPS = 15
const MS_PER_SECOND = 1000
const RING_COUNT = 3
const RING_PERIOD_MS = 3200
const RING_MIN_RADIUS = 34
const RING_GROWTH = 90
const AVATAR_RADIUS = 34
const AVATAR_FONT = '600 30px system-ui, sans-serif'
const TOKEN_BACKGROUND = '--color-app'
const TOKEN_ACCENT = '--color-neon-red'
const TOKEN_TEXT = '--color-white'

/** Builds a WAV blob of a hummed phrase plus its waveform peaks. */
function synthesiseHum() {
  const noteSamples = Math.floor(HUM_NOTE_SECONDS * WAV_SAMPLE_RATE)
  const total = noteSamples * HUM_NOTES_HZ.length
  const dataBytes = total * WAV_BYTES_PER_SAMPLE
  const view = new DataView(new ArrayBuffer(WAV_HEADER_BYTES + dataBytes))
  const writeText = (offset, text) => [...text].forEach((char, index) => view.setUint8(offset + index, char.charCodeAt(0)))
  writeText(0, 'RIFF')
  view.setUint32(4, WAV_HEADER_BYTES - 8 + dataBytes, true)
  writeText(8, 'WAVEfmt ')
  view.setUint32(16, WAV_FMT_CHUNK_BYTES, true)
  view.setUint16(20, WAV_PCM_FORMAT, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, WAV_SAMPLE_RATE, true)
  view.setUint32(28, WAV_SAMPLE_RATE * WAV_BYTES_PER_SAMPLE, true)
  view.setUint16(32, WAV_BYTES_PER_SAMPLE, true)
  view.setUint16(34, WAV_BITS_PER_SAMPLE, true)
  writeText(36, 'data')
  view.setUint32(40, dataBytes, true)

  const levels = []
  let phase = 0
  for (let sample = 0; sample < total; sample += 1) {
    const time = sample / WAV_SAMPLE_RATE
    const frequency = HUM_NOTES_HZ[Math.floor(sample / noteSamples)]
    const vibrato = 1 + HUM_VIBRATO_DEPTH * Math.sin(2 * Math.PI * HUM_VIBRATO_HZ * time)
    phase += (2 * Math.PI * frequency * vibrato) / WAV_SAMPLE_RATE
    const envelope = Math.sin((Math.PI * (sample % noteSamples)) / noteSamples)
    const value = (Math.sin(phase) + 0.3 * Math.sin(2 * phase)) * envelope * HUM_VOLUME
    view.setInt16(WAV_HEADER_BYTES + sample * WAV_BYTES_PER_SAMPLE, value * WAV_MAX_AMPLITUDE, true)
    if (sample % PEAK_WINDOW === 0) levels.push(envelope * PEAK_MAX)
  }
  return { blob: new Blob([view], { type: 'audio/wav' }), duration: total / WAV_SAMPLE_RATE, peaks: toPeaks(levels) }
}

/** The partner's end of a demo call: a real RTCPeerConnection fed by a canvas and a silent audio track. */
class DemoCallPeer {
  /** @param {string} name @param {(type: string, payload: object) => void} emit */
  constructor(name, emit) {
    this.emit = emit
    this.pc = new RTCPeerConnection()
    this.pc.onicecandidate = ({ candidate }) => candidate && emit(MSG.RTC_ICE, { candidate: candidate.toJSON() })
    this.queue = Promise.resolve()
    this.stream = this.#createStream(name)
  }

  #createStream(name) {
    const stream = new MediaStream()
    const AudioContextClass = globalThis.AudioContext || globalThis.webkitAudioContext
    if (AudioContextClass) {
      this.audioContext = new AudioContextClass()
      const output = this.audioContext.createMediaStreamDestination()
      const silence = this.audioContext.createGain()
      silence.gain.value = 0
      const oscillator = this.audioContext.createOscillator()
      oscillator.connect(silence).connect(output)
      oscillator.start()
      output.stream.getAudioTracks().forEach((track) => stream.addTrack(track))
    }

    const canvas = document.createElement('canvas')
    if (!canvas.captureStream) return stream
    canvas.width = CANVAS_WIDTH
    canvas.height = CANVAS_HEIGHT
    const context = canvas.getContext('2d')
    const styles = getComputedStyle(document.documentElement)
    const color = (token) => styles.getPropertyValue(token).trim()
    const centerX = CANVAS_WIDTH / 2
    const centerY = CANVAS_HEIGHT / 2
    const draw = () => {
      context.globalAlpha = 1
      context.fillStyle = color(TOKEN_BACKGROUND)
      context.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT)
      context.strokeStyle = color(TOKEN_ACCENT)
      context.lineWidth = 2
      for (let ring = 0; ring < RING_COUNT; ring += 1) {
        const progress = ((performance.now() / RING_PERIOD_MS + ring / RING_COUNT) % 1 + 1) % 1
        context.globalAlpha = 1 - progress
        context.beginPath()
        context.arc(centerX, centerY, RING_MIN_RADIUS + progress * RING_GROWTH, 0, 2 * Math.PI)
        context.stroke()
      }
      context.globalAlpha = 1
      context.fillStyle = color(TOKEN_ACCENT)
      context.beginPath()
      context.arc(centerX, centerY, AVATAR_RADIUS, 0, 2 * Math.PI)
      context.fill()
      context.fillStyle = color(TOKEN_TEXT)
      context.textAlign = 'center'
      context.textBaseline = 'middle'
      context.font = AVATAR_FONT
      context.fillText(name.charAt(0).toUpperCase(), centerX, centerY + 1)
    }
    draw()
    this.drawTimer = setInterval(draw, MS_PER_SECOND / CANVAS_FPS)
    canvas.captureStream(CANVAS_FPS).getVideoTracks().forEach((track) => stream.addTrack(track))
    return stream
  }

  /** @param {string} type @param {any} payload */
  handle(type, payload) {
    const step = type === MSG.RTC_ICE ? () => this.pc.addIceCandidate(payload.candidate) : () => this.#answer(payload.description)
    this.queue = this.queue.then(step).catch(() => {})
  }

  async #answer(description) {
    await this.pc.setRemoteDescription(description)
    if (description.type !== 'offer') return
    if (!this.attached) {
      this.attached = true
      this.stream.getTracks().forEach((track) => this.pc.addTrack(track, this.stream))
    }
    await this.pc.setLocalDescription()
    this.emit(MSG.RTC_DESCRIPTION, { description: this.pc.localDescription.toJSON() })
  }

  close() {
    clearInterval(this.drawTimer)
    this.stream.getTracks().forEach((track) => track.stop())
    this.audioContext?.close().catch(() => {})
    this.pc.onicecandidate = null
    this.pc.close()
  }
}

/**
 * A session with the same interface as a live one, answered by a scripted partner on this device.
 * Nothing leaves the browser: texts get typed replies, voice notes get a hummed one back, and calls
 * connect through a local WebRTC loopback.
 * @param {{ name: string, city: string }} person
 * @returns {{ initiator: boolean, send: (type: string, payload?: object) => void, subscribe: (callback: (message: { type: string, payload: any }) => void) => () => void, close: () => void }}
 */
export function createDemoSession(person) {
  const subscribers = new Set()
  const timers = new Set()
  let closed = false
  let started = false
  let fallbackIndex = 0
  let voiceIndex = 0
  let cameraOn = false
  let greetedOnCamera = false
  /** @type {DemoCallPeer | undefined} */
  let callPeer
  // Replies are typed one after another, never on top of each other.
  let typingQueue = Promise.resolve()

  const fill = (line) => line.replaceAll('{name}', person.name).replaceAll('{city}', person.city)
  const emit = (type, payload = {}) => {
    if (!closed) subscribers.forEach((callback) => callback({ type, payload }))
  }
  const wait = (ms) =>
    new Promise((resolve) => {
      const timer = setTimeout(() => {
        timers.delete(timer)
        resolve()
      }, ms)
      timers.add(timer)
    })
  const later = (ms, action) => wait(ms).then(() => !closed && action())

  /** Shows the typing indicator for a believable time, then delivers each line. */
  const say = (lines, delay = READ_DELAY_MS) => {
    typingQueue = typingQueue.then(async () => {
      await wait(delay)
      for (const line of lines) {
        emit(MSG.TYPING, { active: true })
        await wait(Math.min(TYPING_BASE_MS + line.length * TYPING_PER_CHAR_MS, TYPING_MAX_MS))
        emit(MSG.TYPING, { active: false })
        emit(MSG.CHAT, { id: createId(), text: fill(line) })
        await wait(BETWEEN_LINES_MS)
      }
    })
  }

  const replyTo = (text) => {
    const lowered = ` ${text.toLowerCase()} `
    const rule = script.rules.find(({ match }) => match.some((word) => lowered.includes(word.length > 1 ? ` ${word}` : word)))
    const options = rule?.replies ?? script.fallback
    fallbackIndex += 1
    say([options[fallbackIndex % options.length]])
  }

  const sendHum = async () => {
    const { blob, duration, peaks } = synthesiseHum()
    const chunks = await blobToChunks(blob)
    const id = createId()
    chunks.forEach((data, index) => {
      emit(MSG.VOICE_NOTE, { id, mime: blob.type, duration, peaks, index, total: chunks.length, data })
    })
  }

  const endCall = () => {
    callPeer?.close()
    callPeer = undefined
    cameraOn = greetedOnCamera = false
  }

  const setCamera = (on) => {
    if (!callPeer || on === cameraOn) return
    cameraOn = on
    emit(MSG.MEDIA_STATE, { mic: true, cam: on })
    if (on && !greetedOnCamera) say([script.videoOn], 0)
    if (on) greetedOnCamera = true
  }

  const handlers = {
    [MSG.CHAT]: ({ text }) => typeof text === 'string' && replyTo(text),
    [MSG.VOICE_NOTE]: ({ index, total, data }) => {
      if (index !== total - 1 || typeof data !== 'string' || data.length > VOICE_CHUNK_CHARS) return
      voiceIndex += 1
      say([script.voiceReplies[voiceIndex % script.voiceReplies.length]], VOICE_REPLY_DELAY_MS)
      typingQueue = typingQueue.then(() => !closed && sendHum())
    },
    [MSG.MEDIA_REQUEST]: ({ video }) =>
      later(CALL_ANSWER_DELAY_MS, () => {
        if (!globalThis.RTCPeerConnection) return emit(MSG.MEDIA_DECLINE)
        endCall()
        callPeer = new DemoCallPeer(person.name, emit)
        emit(MSG.MEDIA_ACCEPT, { video: Boolean(video) })
        emit(MSG.MEDIA_STATE, { mic: true, cam: false })
        if (video) later(CAMERA_REACT_DELAY_MS, () => setCamera(true))
      }),
    [MSG.MEDIA_STATE]: ({ cam }) => later(CAMERA_REACT_DELAY_MS, () => setCamera(Boolean(cam))),
    [MSG.MEDIA_END]: () => {
      if (callPeer) say([script.callEnded])
      endCall()
    },
    [MSG.RTC_DESCRIPTION]: (payload) => callPeer?.handle(MSG.RTC_DESCRIPTION, payload),
    [MSG.RTC_ICE]: (payload) => callPeer?.handle(MSG.RTC_ICE, payload),
    [MSG.LEAVE]: () => close(),
  }

  function close() {
    closed = true
    timers.forEach(clearTimeout)
    timers.clear()
    endCall()
    subscribers.clear()
  }

  return {
    // The visitor makes the first WebRTC offer; the simulated partner only ever answers.
    initiator: true,
    send(type, payload = {}) {
      if (closed) return
      // Delivered on a later task, like a network would, so the sender never re-enters its own handlers.
      later(0, () => handlers[type]?.(payload ?? {}))
    },
    subscribe(callback) {
      subscribers.add(callback)
      if (!started) {
        started = true
        say(script.greeting, GREETING_DELAY_MS)
      }
      return () => subscribers.delete(callback)
    },
    close,
  }
}
