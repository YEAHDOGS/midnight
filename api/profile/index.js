// Public surface of the profile module. Hosts and sibling modules import from here only.
// Integration contract: api/profile/CONTRACT.md.
export { handleProfileRequest, ROUTE_PREFIX } from './handler.js';
export { deleteProfile, getProfileSummaries, readProfile, sweepOrphans, MAX_SUMMARY_IDS, ORPHAN_GRACE_MS } from './store.js';
export { inspectMedia, probeMp4, probeWav, sniffImage } from '../../src/profile/shared/media-probe.js';
export { normalizeProfileText, parsePromptId, parseSlot } from '../../src/profile/shared/validate.js';
export { ERROR, ProfileError } from '../../src/profile/shared/errors.js';
export * from '../../src/profile/shared/limits.js';
export { default as PROMPTS } from '../../src/profile/shared/prompts.json';
