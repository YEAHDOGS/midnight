// Wire protocol for a Midnight conversation. Both peers speak it through `session.send(type, payload)`;
// the backend only relays `{ type, payload }` to the other peer and never needs to understand a payload.
//
//   chat          { id, text }                                    one text message
//   typing        { active }                                      composer activity
//   voice-note    { id, mime, duration, peaks, index, total, data }  one base64 chunk of a recording
//   media-request { video }                                       ask to start a call (opt-in)
//   media-accept  { video }                                       agree to the call
//   media-decline {}                                              refuse the call
//   media-end     {}                                              cancel or hang up
//   media-state   { mic, cam }                                    which tracks the sender is sharing
//   rtc-description { description }                               WebRTC offer or answer
//   rtc-ice       { candidate }                                   WebRTC ICE candidate
//   leave         {}                                              sender left the conversation
//
// The backend tells a peer the other one is gone by emitting any type in PEER_GONE_TYPES.

export const MSG = Object.freeze({
  CHAT: 'chat',
  TYPING: 'typing',
  VOICE_NOTE: 'voice-note',
  MEDIA_REQUEST: 'media-request',
  MEDIA_ACCEPT: 'media-accept',
  MEDIA_DECLINE: 'media-decline',
  MEDIA_END: 'media-end',
  MEDIA_STATE: 'media-state',
  RTC_DESCRIPTION: 'rtc-description',
  RTC_ICE: 'rtc-ice',
  LEAVE: 'leave',
})

/** Incoming types that mean the partner is no longer there (sent by the peer or by the backend). */
export const PEER_GONE_TYPES = Object.freeze(['leave', 'peer-left', 'peer-disconnected', 'disconnect', 'close', 'closed'])

export const MAX_TEXT_LENGTH = 1000
export const MAX_VOICE_SECONDS = 30
/** Base64 characters per voice-note message, small enough for any relay's frame limit. */
export const VOICE_CHUNK_CHARS = 16000
/** Upper bound on chunks accepted for one incoming recording (about 1.5 MB of base64). */
export const MAX_VOICE_CHUNKS = 96
export const VOICE_PEAK_COUNT = 28

const ID_RADIX = 36

/** @returns {string} a locally unique message id */
export function createId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID()
  return Date.now().toString(ID_RADIX) + Math.random().toString(ID_RADIX).slice(2)
}

/**
 * Cleans text typed here or received from the peer: string only, trimmed, length capped.
 * @param {unknown} value
 * @returns {string}
 */
export function cleanText(value) {
  if (typeof value !== 'string') return ''
  return value.trim().slice(0, MAX_TEXT_LENGTH)
}
