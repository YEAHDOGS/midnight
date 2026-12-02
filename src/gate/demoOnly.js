// The demo-only switch, shared by the whole app. A build made with VITE_DEMO_ONLY=true (the default for
// production builds, see .env.production) ships the demo alone: no live entry points, and src/gate/seal.js
// closes every way out to a backend. Import DEMO_ONLY from here; do not read the variable anywhere else.
const ON = 'true';

/** True when this build must never reach a live backend. Compared literally so the bundler can drop live-only code. */
export const DEMO_ONLY = import.meta.env.VITE_DEMO_ONLY === ON;
