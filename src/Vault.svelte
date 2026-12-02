<script>
  // The locked album, demo only: an adult's private album of synthetic placeholders, granted to one match at a time
  // and opened only when both sides choose to. The rules live in src/vault/album.js; this file only shows them.
  // Nothing here is a file, a URL or a thumbnail, and nothing is sent or saved. A locked album renders its status
  // text and no other trace of what is behind it.
  import { untrack } from 'svelte';
  import { fade } from 'svelte/transition';
  import Ban from '@lucide/svelte/icons/ban';
  import Eye from '@lucide/svelte/icons/eye';
  import EyeOff from '@lucide/svelte/icons/eye-off';
  import FlaskConical from '@lucide/svelte/icons/flask-conical';
  import ImageIcon from '@lucide/svelte/icons/image';
  import Lock from '@lucide/svelte/icons/lock';
  import LockOpen from '@lucide/svelte/icons/lock-open';
  import Plus from '@lucide/svelte/icons/plus';
  import ShieldAlert from '@lucide/svelte/icons/shield-alert';
  import UserMinus from '@lucide/svelte/icons/user-minus';
  import X from '@lucide/svelte/icons/x';
  import { LOCKED, MAX_ITEMS, OFFERED, OPEN, incoming, isAdult, outgoing } from './vault/album.js';
  import TEXT from './vault/text.json';

  const MINE = 'mine';
  const PANE_FADE_MS = 180;
  // Placeholder backdrops, indexed by an item's tint (1-6). Spelled out so Tailwind sees every class.
  const TINT_CLASSES = ['bg-tint-1', 'bg-tint-2', 'bg-tint-3', 'bg-tint-4', 'bg-tint-5', 'bg-tint-6'];
  const STATUS_LABELS = /** @type {Record<string, string>} */ (TEXT.status);
  const OUT_TEXT = /** @type {Record<string, string>} */ (TEXT.out);
  const IN_TEXT = /** @type {Record<string, string>} */ (TEXT.in);
  const STATUS_CLASSES = /** @type {Record<string, string>} */ ({
    [LOCKED]: 'border-line text-ink-faint',
    [OFFERED]: 'border-line-strong text-ink-muted',
    [OPEN]: 'border-online bg-online-soft text-online',
  });
  // Actions that shut the album I am viewing: its placeholders go back under cover
  const COVERING = ['close', 'partnerRevoke'];
  /** The simulated partner's moves, as [action, label] rows beside the panel each one affects. */
  const SIM_OUT = /** @type {[import('./vault/album.js').ActionType, string][]} */ ([['partnerOpen', TEXT.sim.partnerOpen], ['partnerClose', TEXT.sim.partnerClose]]);
  const SIM_IN = /** @type {[import('./vault/album.js').ActionType, string][]} */ ([['partnerGrant', TEXT.sim.partnerGrant], ['partnerRevoke', TEXT.sim.partnerRevoke]]);

  const BUTTON_CLASS = 'flex min-w-0 items-center justify-center gap-1.5 border px-3 py-2 text-xs font-semibold transition-[transform,color,background-color,border-color,opacity] duration-200 ease-spring active:scale-95 disabled:opacity-40 tv:px-6 tv:py-4 tv:text-xl';
  const PRIMARY_CLASS = `${BUTTON_CLASS} border-neon-red bg-neon-red text-accent-ink hover:bg-neon-red-hover`;
  const QUIET_CLASS = `${BUTTON_CLASS} border-line text-ink-muted hover:border-line-strong hover:text-ink`;
  const SIM_CLASS = `${BUTTON_CLASS} border-dashed border-demo text-demo hover:bg-demo-soft`;
  const ICON_CLASS = 'size-3.5 shrink-0 tv:size-6';
  const PANEL_CLASS = 'flex min-w-0 flex-col gap-2 bg-card p-3 short:p-2.5 tv:gap-4 tv:p-8';
  const HEADING_CLASS = 'flex items-center justify-between gap-2 font-display text-base leading-tight text-ink tv:text-3xl';
  const BODY_CLASS = 'text-xs leading-relaxed text-ink-muted tv:text-xl';
  const BADGE_CLASS = 'shrink-0 border px-1.5 py-0.5 font-sans text-[10px] font-bold uppercase tracking-wider tv:text-base';

  /**
   * @typedef {{ id: string, name: string, age?: number }} Person
   * @type {{ vault: import('./vault/vault.svelte.js').VaultSession, matches: Person[], onclose?: () => void,
   *   onremove?: (id: string) => void, onblock?: (id: string) => void }}
   */
  let { vault, matches, onclose, onremove, onblock } = $props();

  let selected = $state(MINE);
  /** @type {string | null} the match whose open album is uncovered right now */
  let revealed = $state(null);

  const people = $derived(matches.filter((match) => isAdult(match) && !vault.state.blocked.includes(match.id)));
  const person = $derived(people.find((match) => match.id === selected));
  const outView = $derived(person ? outgoing(vault.state, person.id) : null);
  const inView = $derived(person ? incoming(vault.state, person.id) : null);

  // Whoever is no longer a match loses every grant and choice
  $effect(() => {
    const current = matches;
    untrack(() => vault.sync(current));
  });

  const named = (/** @type {string} */ text, /** @type {string} */ name) => text.replace('{name}', name);

  /** @param {import('./vault/album.js').ActionType} type an album action on the selected match */
  function act(type) {
    if (!person) return;
    if (COVERING.includes(type)) revealed = null;
    vault.send(type, person.id);
  }

  /** @param {'remove' | 'block'} type wipes everything with the selected match, then tells the shell */
  function drop(type) {
    if (!person) return;
    const id = person.id;
    revealed = null;
    selected = MINE;
    vault.send(type, id);
    (type === 'block' ? onblock : onremove)?.(id);
  }
</script>

<!-- Leaving the tab or switching apps puts an open album back under cover -->
<svelte:document onvisibilitychange={() => { if (document.hidden) revealed = null; }} />

{#snippet tiles(/** @type {import('./vault/album.js').Item[]} */ items, /** @type {boolean} */ removable)}
  <ul class="flex flex-wrap gap-1.5 tv:gap-4">
    {#each items as item, index (item.id)}
      <li class="relative flex size-24 shrink-0 items-center justify-center short:size-20 tv:size-44 overflow-hidden border border-line {TINT_CLASSES[item.tint - 1] ?? TINT_CLASSES[0]}"
        in:fade={{ duration: PANE_FADE_MS }}>
        <ImageIcon class="size-5 text-ink/50 tv:size-10" aria-hidden="true" />
        <span class="sr-only">{TEXT.item.replace('{index}', String(index + 1))}, {TEXT.synthetic}</span>
        <span aria-hidden="true" class="absolute inset-x-0 bottom-0 truncate bg-demo-soft px-1 text-center text-[9px] font-bold uppercase tracking-wider text-demo tv:text-sm">{TEXT.synthetic}</span>
        {#if removable}
          <button type="button" onclick={() => vault.send('removeItem', item.id)} aria-label={TEXT.removeItem.replace('{index}', String(index + 1))}
            class="absolute right-0 top-0 flex size-6 items-center justify-center border-b border-l border-line bg-card text-ink-muted transition-[transform,color] duration-200 ease-spring hover:text-ink active:scale-90 tv:size-10">
            <X class="size-3.5 tv:size-6" aria-hidden="true" />
          </button>
        {/if}
      </li>
    {/each}
  </ul>
{/snippet}

{#snippet badge(/** @type {string} */ status)}
  <span class="{BADGE_CLASS} transition-colors duration-200 {STATUS_CLASSES[status]}">{STATUS_LABELS[status]}</span>
{/snippet}

{#snippet simulate(/** @type {[import('./vault/album.js').ActionType, string][]} */ moves, /** @type {string} */ name)}
  <div role="group" aria-label={named(TEXT.simLabel, name)} class="mt-auto flex flex-wrap items-center gap-1.5 border-t border-line pt-2 tv:gap-3 tv:pt-4">
    <span class="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-demo tv:text-base">
      <FlaskConical class="size-3 tv:size-5" aria-hidden="true" />{named(TEXT.simLabel, name)}
    </span>
    {#each moves as [type, label] (type)}
      <button type="button" onclick={() => act(type)} class={SIM_CLASS}>{label}</button>
    {/each}
  </div>
{/snippet}

<section aria-label={TEXT.title} class="grid h-full min-h-0 w-full grid-cols-1 grid-rows-[auto_minmax(0,1fr)_auto] bg-app text-ink">
  <header class="flex items-center justify-between gap-2 border-b border-line px-3 py-2 short:py-1.5 sm:px-4 tv:px-8 tv:py-5">
    <h2 class="flex min-w-0 items-center gap-2 font-display text-lg leading-none text-ink tv:gap-4 tv:text-4xl">
      <Lock class="size-4 shrink-0 text-neon-red tv:size-8" aria-hidden="true" />
      <span class="truncate">{TEXT.title}</span>
      <span class="{BADGE_CLASS} border-neon-red text-neon-red">{TEXT.adultBadge}</span>
    </h2>
    {#if onclose}
      <button type="button" onclick={onclose} aria-label={TEXT.close} class="{QUIET_CLASS} px-2">
        <X class={ICON_CLASS} aria-hidden="true" />
      </button>
    {/if}
  </header>

  {#if !vault.state.adult}
    <div class="flex min-h-0 items-center justify-center overflow-y-auto p-3 tv:p-10">
      <div class="flex w-full max-w-md flex-col items-center gap-3 border border-line bg-card p-5 text-center short:gap-2 short:p-3 tv:max-w-2xl tv:gap-6 tv:p-10">
        <ShieldAlert class="size-8 shrink-0 text-neon-red short:size-5 tv:size-14" aria-hidden="true" />
        <h3 class="font-display text-fluid-title leading-tight text-ink">{TEXT.gateTitle}</h3>
        <p class="text-sm leading-relaxed text-ink-muted short:text-xs tv:text-xl">{TEXT.gateBody}</p>
        <div class="flex flex-wrap items-center justify-center gap-2 pt-1">
          <button type="button" onclick={() => vault.send('confirmAdult')} class={PRIMARY_CLASS}>{TEXT.gateConfirm}</button>
          {#if onclose}<button type="button" onclick={onclose} class={QUIET_CLASS}>{TEXT.gateBack}</button>{/if}
        </div>
      </div>
    </div>
  {:else}
    <div class="grid min-h-0 grid-cols-1 grid-rows-[auto_minmax(0,1fr)] rail:grid-cols-[14rem_minmax(0,1fr)] rail:grid-rows-1 tv:grid-cols-[26rem_minmax(0,1fr)] tallscreen:grid-cols-1 tallscreen:grid-rows-[auto_minmax(0,1fr)]"
      in:fade={{ duration: PANE_FADE_MS }}>
      <!-- Whose album: yours, then one row per match. Rows say only what both of you already know. -->
      <nav aria-label={TEXT.listLabel} class="max-h-28 overflow-y-auto border-b border-line touch-pan-y rail:max-h-none rail:border-b-0 rail:border-r tallscreen:max-h-48 tallscreen:border-b tallscreen:border-r-0">
        <ul class="flex flex-col">
          <li>
            <button type="button" onclick={() => (selected = MINE)} aria-current={person ? undefined : 'true'}
              class="flex w-full items-center justify-between gap-2 border-b border-l-2 border-b-line px-3 py-2 text-left text-xs font-semibold transition-colors duration-200 tv:px-6 tv:py-5 tv:text-xl
                {person ? 'border-l-transparent text-ink-muted hover:bg-card-hover hover:text-ink' : 'border-l-neon-red bg-card text-ink'}">
              <span class="truncate">{TEXT.mine}</span>
              <span class="shrink-0 text-[10px] text-ink-faint tv:text-base">{vault.state.items.length}/{MAX_ITEMS}</span>
            </button>
          </li>
          {#each people as match (match.id)}
            {@const out = outgoing(vault.state, match.id).status}
            {@const theirs = incoming(vault.state, match.id).status}
            {@const current = match.id === person?.id}
            <li>
              <button type="button" onclick={() => { selected = match.id; revealed = null; }} aria-current={current ? 'true' : undefined}
                class="flex w-full items-center justify-between gap-2 border-b border-l-2 border-b-line px-3 py-2 text-left text-xs font-semibold transition-colors duration-200 tv:px-6 tv:py-5 tv:text-xl
                  {current ? 'border-l-neon-red bg-card text-ink' : 'border-l-transparent text-ink-muted hover:bg-card-hover hover:text-ink'}">
                <span class="truncate">{match.name}</span>
                <span class="sr-only">{TEXT.matchStatus.replace('{out}', STATUS_LABELS[out]).replace('{in}', STATUS_LABELS[theirs])}</span>
                <span aria-hidden="true" class="flex shrink-0 items-center gap-1 {out === OPEN || theirs === OPEN ? 'text-online' : 'text-ink-faint'}">
                  {#if out === OPEN || theirs === OPEN}<LockOpen class={ICON_CLASS} />{:else}<Lock class={ICON_CLASS} />{/if}
                </span>
              </button>
            </li>
          {:else}
            <li class="px-3 py-2 text-xs leading-relaxed text-ink-faint tv:px-6 tv:py-5 tv:text-xl">{TEXT.noMatches}</li>
          {/each}
        </ul>
      </nav>

      <div class="min-h-0 overflow-y-auto touch-pan-y">
        {#key person?.id ?? MINE}
          <div class="mx-auto flex w-full max-w-7xl flex-col gap-px bg-line ultrawide:max-w-none" in:fade={{ duration: PANE_FADE_MS }}>
            {#if person && outView && inView}
              <div class="grid grid-cols-1 gap-px lg:grid-cols-2 tallscreen:grid-cols-1">
                <!-- Owner flow: my album, for this one match -->
                <section class={PANEL_CLASS}>
                  <h3 class={HEADING_CLASS}>
                    <span class="truncate">{named(TEXT.outTitle, person.name)}</span>{@render badge(outView.status)}
                  </h3>
                  <p role="status" class={BODY_CLASS}>{named(OUT_TEXT[outView.status], person.name)}</p>
                  <div class="flex flex-wrap gap-2">
                    {#if outView.status === LOCKED}
                      <button type="button" onclick={() => act('grant')} class={PRIMARY_CLASS}>
                        <LockOpen class={ICON_CLASS} aria-hidden="true" /><span class="truncate">{named(TEXT.grant, person.name)}</span>
                      </button>
                    {:else}
                      <button type="button" onclick={() => act('revoke')} class={QUIET_CLASS}>
                        <Lock class={ICON_CLASS} aria-hidden="true" />{TEXT.revoke}
                      </button>
                    {/if}
                  </div>
                  {@render simulate(SIM_OUT, person.name)}
                </section>

                <!-- Viewer flow: their album, for me -->
                <section class={PANEL_CLASS}>
                  <h3 class={HEADING_CLASS}>
                    <span class="truncate">{named(TEXT.inTitle, person.name)}</span>{@render badge(inView.status)}
                  </h3>
                  <p role="status" class={BODY_CLASS}>{named(IN_TEXT[inView.status], person.name)}</p>
                  {#if inView.status === OFFERED}
                    <div class="flex flex-wrap gap-2">
                      <button type="button" onclick={() => act('open')} class={PRIMARY_CLASS}>
                        <LockOpen class={ICON_CLASS} aria-hidden="true" />{TEXT.open}
                      </button>
                    </div>
                  {:else if inView.items}
                    {#if revealed === person.id}
                      {@render tiles(inView.items, false)}
                    {:else}
                      <p class="flex items-center gap-1.5 border border-dashed border-line px-3 py-2 text-xs text-ink-faint tv:px-6 tv:py-4 tv:text-xl">
                        <EyeOff class={ICON_CLASS} aria-hidden="true" />{TEXT.covered}
                      </p>
                    {/if}
                    <div class="flex flex-wrap gap-2">
                      <button type="button" onclick={() => (revealed = revealed === person.id ? null : person.id)} aria-pressed={revealed === person.id} class={PRIMARY_CLASS}>
                        {#if revealed === person.id}<EyeOff class={ICON_CLASS} aria-hidden="true" />{TEXT.cover}{:else}<Eye class={ICON_CLASS} aria-hidden="true" />{TEXT.reveal}{/if}
                      </button>
                      <button type="button" onclick={() => act('close')} class={QUIET_CLASS}>
                        <Lock class={ICON_CLASS} aria-hidden="true" />{TEXT.closeMine}
                      </button>
                    </div>
                  {/if}
                  {@render simulate(SIM_IN, person.name)}
                </section>
              </div>

              <div class="flex flex-wrap items-center gap-2 bg-card p-3 short:p-2.5 tv:gap-4 tv:p-8">
                <button type="button" onclick={() => drop('remove')} class={QUIET_CLASS}>
                  <UserMinus class={ICON_CLASS} aria-hidden="true" />{TEXT.remove}
                </button>
                <button type="button" onclick={() => drop('block')} class="{QUIET_CLASS} hover:border-neon-red hover:text-neon-red">
                  <Ban class={ICON_CLASS} aria-hidden="true" />{TEXT.block}
                </button>
                <p class="min-w-0 flex-1 basis-40 text-[11px] leading-relaxed text-ink-faint tv:text-lg">{TEXT.resetHint}</p>
              </div>
            {:else}
              <!-- My album: placeholders only. There is no way to add a real file here. -->
              <section class={PANEL_CLASS}>
                <h3 class={HEADING_CLASS}>
                  <span class="truncate">{TEXT.mine}</span>
                  <span class="shrink-0 font-sans text-[11px] text-ink-faint tv:text-lg">{TEXT.mineCount.replace('{count}', String(vault.state.items.length)).replace('{max}', String(MAX_ITEMS))}</span>
                </h3>
                <p class={BODY_CLASS}>{TEXT.mineHint}</p>
                {#if vault.state.items.length}
                  {@render tiles(vault.state.items, true)}
                {:else}
                  <p class="border border-dashed border-line px-3 py-2 text-xs text-ink-faint tv:px-6 tv:py-4 tv:text-xl">{TEXT.mineEmpty}</p>
                {/if}
                <div class="flex flex-wrap gap-2">
                  <button type="button" onclick={() => vault.send('addItem')} disabled={vault.state.items.length >= MAX_ITEMS} class={QUIET_CLASS}>
                    <Plus class={ICON_CLASS} aria-hidden="true" />{TEXT.addItem}
                  </button>
                </div>
              </section>
            {/if}
          </div>
        {/key}
      </div>
    </div>
  {/if}

  <p class="flex items-start gap-1.5 border-t border-demo bg-demo-soft px-3 py-1.5 text-[11px] leading-snug text-demo sm:px-4 tv:gap-3 tv:px-8 tv:py-4 tv:text-xl">
    <FlaskConical class="mt-px size-3.5 shrink-0 tv:size-6" aria-hidden="true" />{TEXT.disclosure}
  </p>
</section>
