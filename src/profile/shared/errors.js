// One error type for every rejected profile operation, on the server and in the demo store.

export const ERROR = {
  UNAUTHENTICATED: 'unauthenticated',
  NOT_FOUND: 'not_found',
  METHOD_NOT_ALLOWED: 'method_not_allowed',
  INVALID_INPUT: 'invalid_input',
  INVALID_SLOT: 'invalid_slot',
  INVALID_PROMPT: 'invalid_prompt',
  VERSION_CONFLICT: 'version_conflict',
  EMPTY_BODY: 'empty_body',
  TOO_LARGE: 'too_large',
  UNSUPPORTED_TYPE: 'unsupported_type',
  MALFORMED_MEDIA: 'malformed_media',
  TOO_LONG: 'too_long',
  TOO_SHORT: 'too_short',
  RATE_LIMITED: 'rate_limited',
  STORAGE_FAILED: 'storage_failed',
};

export class ProfileError extends Error {
  /**
   * @param {number} status HTTP status the server answers with
   * @param {string} code one of ERROR, stable for clients
   * @param {string} message plain sentence that is safe to show the person
   * @param {Record<string, unknown>} [details] extra fields merged into the JSON error
   */
  constructor(status, code, message, details = {}) {
    super(message);
    this.name = 'ProfileError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}
