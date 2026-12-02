// The demo's profile client for the hub: src/profile's on-device backend, joined to the shell's session.
// The simulated people from discovery are its seeds, so their read-only profiles can be opened by id, and a
// visitor who has not written a profile yet starts from the name they gave on the entry screen.
import { createDemoProfileClient } from '../profile/client.js';
import FIXTURES from '../lib/profiles.json';

const SEEDS = FIXTURES.map((person) => ({ userId: person.id, name: person.name, bio: person.bio, interests: person.tags }));

/**
 * @param {import('../lib/session.svelte.js').Midnight} app
 * @returns {import('../profile/client.js').ProfileClient}
 */
export function createHubProfileClient(app) {
  const client = createDemoProfileClient({ seeds: SEEDS });
  return {
    ...client,
    async getProfile(userId) {
      const profile = await client.getProfile(userId);
      // Not saved until the visitor saves: the form just opens with the name already in it
      return profile.isOwner && !profile.name ? { ...profile, name: app.me.name } : profile;
    },
  };
}
