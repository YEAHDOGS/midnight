// Compatibility and favorites: the public surface of src/compat/. Import from here, nothing deeper.
// Self-contained and local-only: no network calls, no shared state, one localStorage key ('mn_compat').
//
// SHELL INTEGRATION (nothing in this folder touches App.svelte; the shell owner wires it in):
//
//   import { Compat, CompatPanel, CompatPublic } from './compat/index.js';
//
//   const compat = new Compat();            // once, next to the app's Midnight session; restores from this device
//
//   <!-- The whole feature. Give it a sized box (a sheet, a rail, a route); it scrolls inside itself. -->
//   <CompatPanel {compat} people={app.profiles} onclose={() => (open = false)} />
//       people:  [{ id, name }] to rank in the Matches tab, e.g. the demo's simulated profiles. Demo only.
//       onclose: optional; shows a close button when given.
//
//   <!-- On a simulated person's card: only what that person made public, already filtered for this viewer. -->
//   <CompatPublic view={compat.demoPublic(profile.id)} />
//
//   // Ordering discovery by compatibility (demo): best first, ruled-out people absent.
//   const ranked = compat.rankDemo(app.profiles.map((profile) => profile.id));   // [{ id, band, reasons }]
//
// RULES FOR CALLERS
//   - To show anyone's answers to anyone else, pass them through projectPublic(profile, viewer) and render only
//     its result. Never render a CompatProfile, a matchingView() or evaluatePair() output: those hold private answers.
//   - rankMatches() returns a coarse band, not a number, on purpose. Ranking on private answers lets a determined
//     viewer infer a little by changing their own answers and watching the order; a real service must run it on
//     the server, rate-limit profile edits and keep the bands coarse.
//   - The intimacy section is adults-only and opt-in. The demo takes the visitor's own word for their age; a live
//     service needs real age assurance before sanitizeProfile() is allowed to see `adult: true`.
//   - Everyone ranked here is synthetic (demoProfiles.js). There is no live path in this module.
export { Compat } from './compat.svelte.js';
export { default as CompatPanel } from './CompatPanel.svelte';
export { default as CompatPublic } from './PublicFields.svelte';

// Pure logic, for a future server-side matcher or other screens
export { FIELDS, FIELD_IDS, SECTIONS, SECTION_FAVORITES, SECTION_PERSONALITY, SECTION_INTIMACY, sanitizeProfile } from './fields.js';
export { projectPublic, matchingView } from './privacy.js';
export { rankMatches, evaluatePair, BAND_HIGH, BAND_GOOD, BAND_SOME, BAND_LOW } from './match.js';
export { scoreQuiz, temperamentOf, typeAffinity } from './personality.js';
export { demoCompatProfile } from './demoProfiles.js';
export { fieldLabel, valueLabels } from './labels.js';

/** @typedef {import('./fields.js').CompatProfile} CompatProfile */
/** @typedef {import('./fields.js').Field} CompatField */
/** @typedef {import('./privacy.js').PublicProfile} PublicProfile */
/** @typedef {import('./match.js').Match} CompatMatch */
