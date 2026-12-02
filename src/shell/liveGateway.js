// The one door to live matchmaking (src/live.js), and it is bricked up in a demo-only build.
// The comparison below reads the build variable as a literal on purpose: Vite replaces it at build time, so a
// demo-only build drops the import, and src/live.js never ships. DEMO_ONLY (src/gate/demoOnly.js) stays the
// runtime switch and is checked as well, so a build with an unusual spelling of the flag is still closed.
import { DEMO_ONLY } from '../gate/demoOnly.js';

const DEMO_BUILD_VALUE = 'true';
const CLOSED_MESSAGE = 'Midnight demo build: live matchmaking is not included.';
const CLOSED_ERROR_NAME = 'SecurityError';

/** @type {(() => Promise<typeof import('../live.js')>) | null} */
let loadLive = null;
if (import.meta.env.VITE_DEMO_ONLY !== DEMO_BUILD_VALUE) loadLive = () => import('../live.js');

/**
 * Midnight's LiveConnect (src/lib/session.svelte.js): pairs with a real stranger, or rejects in a demo-only build.
 * @type {import('../lib/session.svelte.js').LiveConnect}
 */
export async function connectLive(request, signal) {
  if (DEMO_ONLY || !loadLive) throw new DOMException(CLOSED_MESSAGE, CLOSED_ERROR_NAME);
  const live = await loadLive();
  return live.connect(request, signal);
}
