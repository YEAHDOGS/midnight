import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOCKED, MAX_ITEMS, OFFERED, OPEN, createVault, incoming, isAdult, outgoing, reduce } from './album.js';

const MARA = { id: 'sim-mara', age: 27 };
const JONAS = { id: 'sim-jonas', age: 31 };
const MINOR = { id: 'sim-minor', age: 17 };
const AGELESS = { id: 'sim-ageless' };
const LOCKED_VIEW = { status: LOCKED };
const OFFERED_VIEW = { status: OFFERED };

/**
 * @param {import('./album.js').Vault} vault
 * @param {...[import('./album.js').ActionType, string?]} steps
 */
function run(vault, ...steps) {
  return steps.reduce((state, [type, id]) => reduce(state, { type, id }), vault);
}

/** A confirmed adult with two adult matches and nothing shared. */
function matched() {
  return reduce(run(createVault(), ['confirmAdult']), { type: 'sync', matches: [MARA, JONAS, MINOR, AGELESS] });
}

afterEach(() => vi.unstubAllGlobals());

describe('adults only', () => {
  it('ignores every album action until the visitor confirms they are an adult', () => {
    const vault = reduce(createVault(), { type: 'sync', matches: [MARA] });
    const after = run(vault, ['grant', MARA.id], ['partnerGrant', MARA.id], ['open', MARA.id], ['addItem']);
    expect(after).toEqual(vault);
    expect(incoming(after, MARA.id)).toEqual(LOCKED_VIEW);
  });

  it('never lets a match without an adult age hold a grant', () => {
    expect(isAdult(MINOR)).toBe(false);
    expect(isAdult(AGELESS)).toBe(false);
    const vault = run(matched(), ['grant', MINOR.id], ['partnerGrant', MINOR.id], ['open', MINOR.id], ['grant', AGELESS.id]);
    expect(vault.links).toEqual({});
    expect(incoming(vault, MINOR.id)).toEqual(LOCKED_VIEW);
    expect(outgoing(vault, AGELESS.id)).toEqual(LOCKED_VIEW);
  });
});

describe('grants', () => {
  it('gives a new match nothing', () => {
    const vault = matched();
    expect(vault.links).toEqual({});
    expect(incoming(vault, MARA.id)).toEqual(LOCKED_VIEW);
    expect(outgoing(vault, MARA.id)).toEqual(LOCKED_VIEW);
  });

  it('is per match: granting one person opens nothing for another', () => {
    const vault = run(matched(), ['grant', MARA.id], ['partnerOpen', MARA.id], ['partnerOpen', JONAS.id]);
    expect(outgoing(vault, MARA.id).status).toBe(OPEN);
    expect(outgoing(vault, JONAS.id)).toEqual(LOCKED_VIEW);
  });

  it('needs both sides: a grant alone stays shut, and nobody can open what was not offered', () => {
    const granted = run(matched(), ['grant', MARA.id]);
    expect(outgoing(granted, MARA.id)).toEqual(OFFERED_VIEW);

    const unoffered = run(matched(), ['open', MARA.id], ['partnerOpen', MARA.id]);
    expect(incoming(unoffered, MARA.id)).toEqual(LOCKED_VIEW);
    expect(outgoing(unoffered, MARA.id)).toEqual(LOCKED_VIEW);

    const offered = run(matched(), ['partnerGrant', MARA.id]);
    expect(incoming(offered, MARA.id)).toEqual(OFFERED_VIEW);
    expect(incoming(run(offered, ['open', MARA.id]), MARA.id).status).toBe(OPEN);
  });

  it('keeps the two directions apart: sharing mine does not open theirs', () => {
    const vault = run(matched(), ['grant', MARA.id], ['partnerOpen', MARA.id]);
    expect(incoming(vault, MARA.id)).toEqual(LOCKED_VIEW);
  });

  it('shows the owner\'s placeholders to the viewer only while open', () => {
    const vault = run(matched(), ['grant', MARA.id], ['partnerOpen', MARA.id]);
    expect(outgoing(vault, MARA.id).items).toEqual(vault.items);
    expect(outgoing(run(vault, ['partnerClose', MARA.id]), MARA.id)).toEqual(OFFERED_VIEW);
  });
});

describe('revocation', () => {
  it('shuts the album at once and needs a fresh choice after a new grant', () => {
    const open = run(matched(), ['grant', MARA.id], ['partnerOpen', MARA.id]);
    const revoked = run(open, ['revoke', MARA.id]);
    expect(outgoing(revoked, MARA.id)).toEqual(LOCKED_VIEW);
    expect(outgoing(run(revoked, ['grant', MARA.id]), MARA.id)).toEqual(OFFERED_VIEW);
  });

  it('works the same when the partner revokes theirs', () => {
    const open = run(matched(), ['partnerGrant', MARA.id], ['open', MARA.id]);
    const revoked = run(open, ['partnerRevoke', MARA.id]);
    expect(incoming(revoked, MARA.id)).toEqual(LOCKED_VIEW);
    expect(incoming(run(revoked, ['partnerGrant', MARA.id]), MARA.id)).toEqual(OFFERED_VIEW);
  });

  it('lets the viewer close an album without touching the grant', () => {
    const vault = run(matched(), ['partnerGrant', MARA.id], ['open', MARA.id], ['close', MARA.id]);
    expect(incoming(vault, MARA.id)).toEqual(OFFERED_VIEW);
  });
});

describe('remove and block', () => {
  /** Both albums open with Mara, one open with Jonas. */
  const bothOpen = () => run(matched(),
    ['grant', MARA.id], ['partnerOpen', MARA.id], ['partnerGrant', MARA.id], ['open', MARA.id],
    ['grant', JONAS.id], ['partnerOpen', JONAS.id]);

  it('remove wipes both directions for that match and leaves others alone', () => {
    const vault = run(bothOpen(), ['remove', MARA.id]);
    expect(vault.links[MARA.id]).toBeUndefined();
    expect(incoming(vault, MARA.id)).toEqual(LOCKED_VIEW);
    expect(outgoing(vault, MARA.id)).toEqual(LOCKED_VIEW);
    expect(outgoing(vault, JONAS.id).status).toBe(OPEN);
  });

  it('block wipes both directions and refuses everything afterwards, even after a new match', () => {
    const blocked = run(bothOpen(), ['block', MARA.id]);
    const rematched = reduce(blocked, { type: 'sync', matches: [MARA, JONAS] });
    const after = run(rematched, ['grant', MARA.id], ['partnerGrant', MARA.id], ['open', MARA.id], ['partnerOpen', MARA.id]);
    expect(after.links[MARA.id]).toBeUndefined();
    expect(incoming(after, MARA.id)).toEqual(LOCKED_VIEW);
    expect(outgoing(after, MARA.id)).toEqual(LOCKED_VIEW);
  });

  it('wipes a match that drops out of the match list, with nothing restored when they return', () => {
    const gone = reduce(bothOpen(), { type: 'sync', matches: [JONAS] });
    expect(gone.links[MARA.id]).toBeUndefined();
    const back = reduce(gone, { type: 'sync', matches: [MARA, JONAS] });
    expect(incoming(back, MARA.id)).toEqual(LOCKED_VIEW);
    expect(outgoing(back, MARA.id)).toEqual(LOCKED_VIEW);
  });

  it('blocks before the adult confirmation too', () => {
    const vault = run(createVault(), ['block', MARA.id]);
    expect(vault.blocked).toEqual([MARA.id]);
  });
});

describe('what a locked album gives away', () => {
  it('nothing but its status, whatever the album holds', () => {
    const few = run(matched(), ['removeItem', 'mine-1'], ['removeItem', 'mine-2'], ['grant', MARA.id]);
    const many = run(matched(), ['addItem'], ['addItem'], ['grant', MARA.id]);
    expect(Object.keys(outgoing(few, MARA.id))).toEqual(['status']);
    expect(outgoing(few, MARA.id)).toEqual(outgoing(many, MARA.id));
    expect(Object.keys(incoming(run(matched(), ['partnerGrant', MARA.id]), MARA.id))).toEqual(['status']);
  });

  it('keeps no trace of a partner\'s album in state until it is open', () => {
    const offered = run(matched(), ['partnerGrant', MARA.id]);
    expect(JSON.stringify(offered)).not.toContain(`${MARA.id}-`);
  });

  it('holds only synthetic placeholders: an id and a tint, never a file or an address', () => {
    const open = run(matched(), ['partnerGrant', MARA.id], ['open', MARA.id], ['grant', MARA.id], ['partnerOpen', MARA.id]);
    const items = [...(incoming(open, MARA.id).items ?? []), ...(outgoing(open, MARA.id).items ?? [])];
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) expect(Object.keys(item).sort()).toEqual(['id', 'tint']);
  });
});

describe('the owner\'s album', () => {
  it('stops at the placeholder limit', () => {
    const steps = /** @type {[import('./album.js').ActionType][]} */ (Array.from({ length: MAX_ITEMS + 2 }, () => ['addItem']));
    expect(run(matched(), ...steps).items).toHaveLength(MAX_ITEMS);
  });

  it('never reuses a placeholder id after a removal', () => {
    const vault = run(matched(), ['removeItem', 'mine-3'], ['addItem']);
    expect(vault.items.map((item) => item.id)).toEqual(['mine-1', 'mine-2', 'mine-4']);
  });
});

describe('local demo only', () => {
  it('never reaches for storage or the network', () => {
    const storage = { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn() };
    const network = vi.fn();
    vi.stubGlobal('localStorage', storage);
    vi.stubGlobal('sessionStorage', storage);
    vi.stubGlobal('fetch', network);
    const vault = run(matched(), ['grant', MARA.id], ['partnerOpen', MARA.id], ['partnerGrant', MARA.id], ['open', MARA.id], ['block', MARA.id]);
    incoming(vault, MARA.id);
    outgoing(vault, MARA.id);
    expect(storage.getItem).not.toHaveBeenCalled();
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
  });
});
