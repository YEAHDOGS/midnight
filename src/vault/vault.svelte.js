// The locked album's state for one visit. Held in memory only: a reload, or leaving the page, forgets all of it.
// Create one where the matches live (the shell or the session) and hand it to src/Vault.svelte.
import { createVault, reduce } from './album.js';

export class VaultSession {
  /** @type {import('./album.js').Vault} read it through incoming() and outgoing() in album.js */
  state = $state.raw(createVault());

  /**
   * @param {import('./album.js').ActionType} type
   * @param {string} [id] the match, or the placeholder for removeItem
   */
  send(type, id) {
    this.state = reduce(this.state, { type, id });
  }

  /** @param {import('./album.js').Match[]} matches the current matches; links with anyone else are wiped */
  sync(matches) {
    this.state = reduce(this.state, { type: 'sync', matches });
  }
}
