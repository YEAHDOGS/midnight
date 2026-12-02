import { MSG } from './protocol.js'

// STUN only: enough for most home networks. Pass `session.iceServers` (with TURN) to reach strict NATs.
const DEFAULT_ICE_SERVERS = [{ urls: 'stun:stun.cloudflare.com:3478' }]
const VIDEO_CONSTRAINTS = { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }
const REQUEST_TIMEOUT_MS = 30000
const CONNECT_TIMEOUT_MS = 20000
const DESCRIPTION_TYPES = ['offer', 'answer']

/** Call phases, in the order a call moves through them. */
export const PHASE = Object.freeze({
  IDLE: 'idle',
  PREPARING: 'preparing',
  OUTGOING: 'outgoing',
  INCOMING: 'incoming',
  CONNECTING: 'connecting',
  ACTIVE: 'active',
})

/** Why the last call stopped; the component turns these into sentences. */
export const CALL_NOTICE = Object.freeze({
  PERMISSION: 'permission',
  UNSUPPORTED: 'unsupported',
  DECLINED: 'declined',
  NO_ANSWER: 'no-answer',
  FAILED: 'failed',
  ENDED: 'ended',
  MISSED: 'missed',
})

/** @returns {boolean} whether this browser can make calls */
export function canCall() {
  return Boolean(navigator.mediaDevices?.getUserMedia && globalThis.RTCPeerConnection)
}

/**
 * @typedef {object} CallState
 * @property {string} phase one of PHASE
 * @property {MediaStream | null} localStream
 * @property {MediaStream | null} remoteStream
 * @property {boolean} micOn
 * @property {boolean} camOn
 * @property {boolean} remoteMic
 * @property {boolean} remoteCam
 * @property {boolean} incomingVideo the partner's request asked for video
 * @property {boolean} camBusy the camera is being switched
 * @property {string} notice one of CALL_NOTICE, or ''
 */

const IDLE_STATE = Object.freeze({
  phase: PHASE.IDLE,
  localStream: null,
  remoteStream: null,
  micOn: false,
  camOn: false,
  remoteMic: false,
  remoteCam: false,
  incomingVideo: false,
  camBusy: false,
  notice: '',
})

/**
 * One opt-in voice/video call over WebRTC. Nothing touches the camera or microphone until the user asks
 * for a call or accepts one, and both people must agree before a connection is made.
 * Signalling follows the "perfect negotiation" pattern: the impolite peer makes the first offer.
 */
export class CallController {
  /** @type {CallState} */
  state = { ...IDLE_STATE }
  /** @type {RTCPeerConnection | undefined} */
  #pc
  #tracksAttached = false
  #makingOffer = false
  #ignoreOffer = false
  /** The partner asked for a call while this side was still opening its own microphone to ask. */
  #remoteAsked = false
  /** Bumped on every reset so late async results from an old call are dropped. */
  #generation = 0
  #queue = Promise.resolve()
  #timer

  /**
   * @param {object} options
   * @param {(type: string, payload: object) => void} options.send
   * @param {boolean} options.polite true for the peer that yields when two offers collide
   * @param {RTCIceServer[]} [options.iceServers]
   * @param {(state: CallState) => void} options.onChange
   */
  constructor({ send, polite, iceServers, onChange }) {
    this.send = send
    this.polite = polite
    this.iceServers = Array.isArray(iceServers) && iceServers.length ? iceServers : DEFAULT_ICE_SERVERS
    this.onChange = onChange
  }

  #update(patch) {
    this.state = { ...this.state, ...patch }
    this.onChange(this.state)
  }

  /** Ends everything locally without telling the partner. */
  #reset(notice = '') {
    this.#generation += 1
    clearTimeout(this.#timer)
    this.state.localStream?.getTracks().forEach((track) => track.stop())
    if (this.#pc) {
      this.#pc.onicecandidate = this.#pc.ontrack = this.#pc.onnegotiationneeded = this.#pc.onconnectionstatechange = null
      this.#pc.close()
      this.#pc = undefined
    }
    this.#tracksAttached = this.#makingOffer = this.#ignoreOffer = this.#remoteAsked = false
    this.#update({ ...IDLE_STATE, notice })
  }

  /** Opens the microphone, plus the camera when asked. Falls back to voice if only the camera fails. */
  async #acquire(video) {
    try {
      return await navigator.mediaDevices.getUserMedia({ audio: true, video: video ? VIDEO_CONSTRAINTS : false })
    } catch (error) {
      if (!video) throw error
      return navigator.mediaDevices.getUserMedia({ audio: true })
    }
  }

  /** Moves into PREPARING and returns the local stream, or null when it failed or the call was reset meanwhile. */
  async #prepare(video) {
    if (!canCall()) {
      this.#reset(CALL_NOTICE.UNSUPPORTED)
      return null
    }
    const answering = this.state.phase === PHASE.INCOMING
    this.#update({ phase: PHASE.PREPARING, notice: '' })
    const generation = this.#generation
    let stream
    try {
      stream = await this.#acquire(video)
    } catch {
      if (generation !== this.#generation) return null
      // The partner is waiting on an answer, so tell them it is a no.
      if (answering || this.#remoteAsked) this.send(MSG.MEDIA_DECLINE, {})
      this.#reset(CALL_NOTICE.PERMISSION)
      return null
    }
    if (generation !== this.#generation) {
      stream.getTracks().forEach((track) => track.stop())
      return null
    }
    this.#update({ localStream: stream, micOn: true, camOn: stream.getVideoTracks().length > 0 })
    return stream
  }

  /** Asks the partner for a call. @param {boolean} video start with the camera on */
  async request(video) {
    if (this.state.phase !== PHASE.IDLE) return
    if (!(await this.#prepare(video))) return
    if (this.#remoteAsked) {
      this.send(MSG.MEDIA_ACCEPT, { video: this.state.camOn })
      return this.#connect()
    }
    this.#update({ phase: PHASE.OUTGOING })
    this.send(MSG.MEDIA_REQUEST, { video: this.state.camOn })
    this.#timer = setTimeout(() => {
      this.send(MSG.MEDIA_END, {})
      this.#reset(CALL_NOTICE.NO_ANSWER)
    }, REQUEST_TIMEOUT_MS)
  }

  /** Accepts the partner's request. @param {boolean} video join with the camera on */
  async accept(video) {
    if (this.state.phase !== PHASE.INCOMING) return
    if (!(await this.#prepare(video))) return
    this.send(MSG.MEDIA_ACCEPT, { video: this.state.camOn })
    this.#connect()
  }

  decline() {
    if (this.state.phase !== PHASE.INCOMING) return
    this.send(MSG.MEDIA_DECLINE, {})
    this.#reset()
  }

  /** Cancels a request or hangs up, and tells the partner. */
  end() {
    const { phase } = this.state
    if (phase === PHASE.IDLE) return
    this.send(MSG.MEDIA_END, {})
    this.#reset(phase === PHASE.ACTIVE ? CALL_NOTICE.ENDED : '')
  }

  /** Stops the call without sending anything; used when the conversation itself is closing. */
  destroy() {
    this.#reset()
  }

  clearNotice() {
    if (this.state.notice) this.#update({ notice: '' })
  }

  #sendState() {
    this.send(MSG.MEDIA_STATE, { mic: this.state.micOn, cam: this.state.camOn })
  }

  /** @param {boolean} on */
  setMic(on) {
    const track = this.state.localStream?.getAudioTracks()[0]
    if (!track) return
    track.enabled = on
    this.#update({ micOn: on })
    this.#sendState()
  }

  /** Turns the camera on or off mid-call. @param {boolean} on */
  async setCamera(on) {
    const { localStream, camOn, camBusy } = this.state
    if (!localStream || camBusy || on === camOn) return
    const generation = this.#generation
    const videoLine = this.#pc?.getTransceivers().find((transceiver) => transceiver.receiver.track.kind === 'video')
    const tracks = localStream.getAudioTracks()

    if (!on) {
      localStream.getVideoTracks().forEach((track) => track.stop())
      await videoLine?.sender.replaceTrack(null).catch(() => {})
      if (generation !== this.#generation) return
      this.#update({ localStream: new MediaStream(tracks), camOn: false })
      this.#sendState()
      return
    }

    this.#update({ camBusy: true })
    let track
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: VIDEO_CONSTRAINTS })
      track = stream.getVideoTracks()[0]
    } catch {
      if (generation === this.#generation) this.#update({ camBusy: false, notice: CALL_NOTICE.PERMISSION })
      return
    }
    if (generation !== this.#generation) return track.stop()
    const stream = new MediaStream([...tracks, track])
    if (videoLine) {
      await videoLine.sender.replaceTrack(track).catch(() => {})
      // Changing direction fires negotiationneeded, which renegotiates so the partner starts receiving.
      if (videoLine.direction === 'recvonly') videoLine.direction = 'sendrecv'
      if (videoLine.direction === 'inactive') videoLine.direction = 'sendonly'
    } else if (this.#tracksAttached) {
      this.#pc?.addTrack(track, stream)
    }
    this.#update({ localStream: stream, camOn: true, camBusy: false, notice: '' })
    this.#sendState()
  }

  /** Adds the local tracks to the connection once. A voice-only caller still offers to receive video. */
  #attachLocalTracks() {
    if (this.#tracksAttached || !this.#pc || !this.state.localStream) return
    this.#tracksAttached = true
    const stream = this.state.localStream
    stream.getTracks().forEach((track) => this.#pc.addTrack(track, stream))
    const hasVideoLine = this.#pc.getTransceivers().some((transceiver) => transceiver.receiver.track.kind === 'video')
    if (!hasVideoLine) this.#pc.addTransceiver('video', { direction: 'recvonly' })
  }

  #connect() {
    clearTimeout(this.#timer)
    const pc = new RTCPeerConnection({ iceServers: this.iceServers })
    this.#pc = pc
    const remoteStream = new MediaStream()
    this.#update({ phase: PHASE.CONNECTING, remoteStream, remoteMic: true, incomingVideo: false })

    pc.onicecandidate = ({ candidate }) => candidate && this.send(MSG.RTC_ICE, { candidate: candidate.toJSON() })
    pc.ontrack = ({ track }) => {
      const current = this.state.remoteStream?.getTracks() ?? []
      if (current.includes(track)) return
      // A fresh MediaStream object makes the <video> element pick up the new track.
      this.#update({ remoteStream: new MediaStream([...current, track]) })
    }
    pc.onnegotiationneeded = async () => {
      try {
        this.#makingOffer = true
        await pc.setLocalDescription()
        if (pc === this.#pc) this.send(MSG.RTC_DESCRIPTION, { description: pc.localDescription.toJSON() })
      } catch {
        this.#fail(pc)
      } finally {
        this.#makingOffer = false
      }
    }
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        clearTimeout(this.#timer)
        this.#update({ phase: PHASE.ACTIVE })
      }
      if (pc.connectionState === 'failed') this.#fail(pc)
    }

    this.#timer = setTimeout(() => this.#fail(pc), CONNECT_TIMEOUT_MS)
    this.#sendState()
    // The impolite peer adds its tracks now, which triggers the first offer. The polite peer waits for it.
    if (!this.polite) this.#attachLocalTracks()
  }

  #fail(pc) {
    if (pc !== this.#pc) return
    this.send(MSG.MEDIA_END, {})
    this.#reset(CALL_NOTICE.FAILED)
  }

  async #onDescription(description) {
    const pc = this.#pc
    const valid = pc && DESCRIPTION_TYPES.includes(description?.type) && typeof description.sdp === 'string'
    if (!valid) return
    const collision = description.type === 'offer' && (this.#makingOffer || pc.signalingState !== 'stable')
    this.#ignoreOffer = !this.polite && collision
    if (this.#ignoreOffer) return
    await pc.setRemoteDescription({ type: description.type, sdp: description.sdp })
    if (description.type !== 'offer') return
    this.#attachLocalTracks()
    await pc.setLocalDescription()
    if (pc === this.#pc) this.send(MSG.RTC_DESCRIPTION, { description: pc.localDescription.toJSON() })
  }

  async #onCandidate(candidate) {
    if (!this.#pc || !candidate || typeof candidate !== 'object') return
    try {
      await this.#pc.addIceCandidate(candidate)
    } catch (error) {
      if (!this.#ignoreOffer) throw error
    }
  }

  /**
   * Feeds one incoming message. Returns true when it was a call message.
   * @param {string} type
   * @param {any} payload
   * @returns {boolean}
   */
  handle(type, payload) {
    const { phase } = this.state
    switch (type) {
      case MSG.MEDIA_REQUEST:
        if (phase === PHASE.IDLE) this.#update({ phase: PHASE.INCOMING, incomingVideo: Boolean(payload?.video), notice: '' })
        // Both asked at the same moment: each request counts as the other's acceptance.
        if (phase === PHASE.OUTGOING) this.#connect()
        if (phase === PHASE.PREPARING) this.#remoteAsked = true
        return true
      case MSG.MEDIA_ACCEPT:
        if (phase === PHASE.OUTGOING) this.#connect()
        return true
      case MSG.MEDIA_DECLINE:
        if (phase === PHASE.OUTGOING) this.#reset(CALL_NOTICE.DECLINED)
        return true
      case MSG.MEDIA_END:
        if (phase === PHASE.INCOMING) this.#reset(CALL_NOTICE.MISSED)
        else if (phase !== PHASE.IDLE) this.#reset(CALL_NOTICE.ENDED)
        return true
      case MSG.MEDIA_STATE:
        if (phase !== PHASE.IDLE) this.#update({ remoteMic: Boolean(payload?.mic), remoteCam: Boolean(payload?.cam) })
        return true
      case MSG.RTC_DESCRIPTION:
      case MSG.RTC_ICE: {
        // Signalling is handled strictly in order, so a candidate never overtakes its description.
        const pc = this.#pc
        const step = type === MSG.RTC_ICE ? () => this.#onCandidate(payload?.candidate) : () => this.#onDescription(payload?.description)
        this.#queue = this.#queue.then(step).catch(() => this.#fail(pc))
        return true
      }
      default:
        return false
    }
  }
}
