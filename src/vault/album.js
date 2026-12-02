// The locked album's rules, as one pure reducer and two read-only views. Nothing here touches storage, the
// network or a file: an album is a list of synthetic placeholders, and all state lives in memory for one visit.
//
// The rules, in order of strength:
//   1. Adults only. Nothing but a block or a reset works before the visitor confirms they are 18 or older, and a
//      match without an adult age can never hold a grant.
//   2. Matching grants nothing. A match starts with no link at all.
//   3. Access is per match and two-sided: the owner grants, then the viewer chooses to open. Either can undo it.
//   4. Revoking also clears the viewer's choice, so a later grant needs a fresh one.
//   5. Removing or blocking a match wipes everything between the two, in both directions.
//   6. A locked view carries its status and nothing else: no items, no count, no hint that an album exists.

export const ADULT_AGE = 18;
export const MAX_ITEMS = 6;
const STARTER_ITEMS = 3;
// Placeholder backdrops: the six tint tokens in src/styles/theme.css
const TINTS = 6;
// A simulated partner's album holds between this many placeholders and this many more
const PARTNER_MIN_ITEMS = 2;
const PARTNER_ITEM_SPREAD = 3;
const HASH_SEED = 7;
const HASH_FACTOR = 31;
const MY_ITEM_PREFIX = 'mine-';

export const LOCKED = 'locked';
export const OFFERED = 'offered';
export const OPEN = 'open';

/**
 * @typedef {{ id: string, tint: number }} Item a synthetic placeholder: never a file, URL or thumbnail
 * @typedef {{ shared: boolean, theyOpened: boolean, offered: boolean, opened: boolean }} Link
 *   shared/theyOpened: my album, granted by me and opened by them. offered/opened: their album, granted by them and opened by me.
 * @typedef {{ id: string, age?: number }} Match
 * @typedef {{ adult: boolean, items: Item[], made: number, known: string[], links: Record<string, Link>, blocked: string[] }} Vault
 * @typedef {{ status: string, items?: Item[] }} View
 * @typedef {'confirmAdult' | 'addItem' | 'removeItem' | 'sync' | 'remove' | 'block' | 'grant' | 'revoke' | 'open' | 'close'
 *   | 'partnerGrant' | 'partnerRevoke' | 'partnerOpen' | 'partnerClose'} ActionType
 * @typedef {{ type: ActionType, id?: string, matches?: Match[] }} Action
 */

/** @type {Link} */
const NO_LINK = { shared: false, theyOpened: false, offered: false, opened: false };

/** What each link action changes. A falsy result means the action is not allowed right now. */
const LINK_RULES = /** @type {Record<string, (link: Link) => Partial<Link> | false>} */ ({
  grant: () => ({ shared: true }),
  revoke: () => ({ shared: false, theyOpened: false }),
  open: (link) => link.offered && { opened: true },
  close: () => ({ opened: false }),
  // The simulated partner's side of the same four moves
  partnerGrant: () => ({ offered: true }),
  partnerRevoke: () => ({ offered: false, opened: false }),
  partnerOpen: (link) => link.shared && { theyOpened: true },
  partnerClose: () => ({ theyOpened: false }),
});

const tintAt = (/** @type {number} */ index) => (index % TINTS) + 1;

/** @returns {Vault} a fresh vault: unconfirmed, a few placeholders, nothing granted to anyone */
export function createVault() {
  const items = Array.from({ length: STARTER_ITEMS }, (_, index) => ({ id: `${MY_ITEM_PREFIX}${index + 1}`, tint: tintAt(index) }));
  return { adult: false, items, made: STARTER_ITEMS, known: [], links: {}, blocked: [] };
}

/** @param {Match} match only a match with a stated adult age can take part */
export function isAdult(match) {
  return typeof match.age === 'number' && match.age >= ADULT_AGE;
}

/**
 * A simulated partner's placeholders, made up from their id at the moment their album opens. Never kept in state,
 * so a locked album has nothing to leak.
 * @param {string} id
 * @returns {Item[]}
 */
function partnerItems(id) {
  let hash = HASH_SEED;
  for (const char of id) hash = (hash * HASH_FACTOR + char.charCodeAt(0)) >>> 0;
  const count = PARTNER_MIN_ITEMS + (hash % PARTNER_ITEM_SPREAD);
  return Array.from({ length: count }, (_, index) => ({ id: `${id}-${index + 1}`, tint: tintAt(hash + index) }));
}

/**
 * Drops every link with someone, both directions.
 * @param {Record<string, Link>} links
 * @param {(id: string) => boolean} keep
 */
function prune(links, keep) {
  return Object.fromEntries(Object.entries(links).filter(([id]) => keep(id)));
}

/**
 * @param {Vault} vault
 * @param {Action} action
 * @returns {Vault} a new vault, or the same one when the action is not allowed
 */
export function reduce(vault, action) {
  const { type, id } = action;

  // Resets work at any time, confirmed or not
  if (type === 'sync') {
    const known = (action.matches ?? []).filter((match) => isAdult(match) && !vault.blocked.includes(match.id)).map((match) => match.id);
    return { ...vault, known, links: prune(vault.links, (other) => known.includes(other)) };
  }
  if (type === 'remove' || type === 'block') {
    if (!id) return vault;
    const blocked = type === 'block' && !vault.blocked.includes(id) ? [...vault.blocked, id] : vault.blocked;
    const known = type === 'block' ? vault.known.filter((other) => other !== id) : vault.known;
    return { ...vault, known, blocked, links: prune(vault.links, (other) => other !== id) };
  }

  if (type === 'confirmAdult') return { ...vault, adult: true };
  if (!vault.adult) return vault;

  if (type === 'addItem') {
    if (vault.items.length >= MAX_ITEMS) return vault;
    const made = vault.made + 1;
    return { ...vault, made, items: [...vault.items, { id: `${MY_ITEM_PREFIX}${made}`, tint: tintAt(made - 1) }] };
  }
  if (type === 'removeItem') return { ...vault, items: vault.items.filter((item) => item.id !== id) };

  const rule = LINK_RULES[type];
  if (!rule || !id || !vault.known.includes(id)) return vault;
  const link = vault.links[id] ?? NO_LINK;
  const change = rule(link);
  if (!change) return vault;
  return { ...vault, links: { ...vault.links, [id]: { ...link, ...change } } };
}

/**
 * @param {boolean} granted
 * @param {boolean} opened
 * @param {() => Item[]} items read only once both sides have agreed
 * @returns {View}
 */
function view(granted, opened, items) {
  if (!granted) return { status: LOCKED };
  if (!opened) return { status: OFFERED };
  return { status: OPEN, items: items() };
}

/**
 * What I can see of a match's album. Locked and offered carry a status and nothing else.
 * @param {Vault} vault
 * @param {string} id
 * @returns {View}
 */
export function incoming(vault, id) {
  const link = vault.adult ? vault.links[id] : undefined;
  return view(Boolean(link?.offered), Boolean(link?.opened), () => partnerItems(id));
}

/**
 * What a match can see of my album. Locked and offered carry a status and nothing else.
 * @param {Vault} vault
 * @param {string} id
 * @returns {View}
 */
export function outgoing(vault, id) {
  const link = vault.adult ? vault.links[id] : undefined;
  return view(Boolean(link?.shared), Boolean(link?.theyOpened), () => vault.items);
}
