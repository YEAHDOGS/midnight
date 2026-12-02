// Standalone Worker for developing and verifying the wall on its own, without the shared entry:
//   cd api/wall/dev && npx --yes wrangler dev
// The app's real entry (api/src/index.js) wires the same two exports; see ../INTEGRATION.md.
import { handleWallRequest } from '../index.js';

export { WallRoom } from '../index.js';

export default {
  /** @param {Request} request @param {any} env */
  async fetch(request, env) {
    return (await handleWallRequest(request, env)) ?? new Response(null, { status: 404 });
  },
};
