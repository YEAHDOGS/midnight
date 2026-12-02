<script module>
  // State that has to outlive the hub: a chat replaces the hub on screen, and leaving the chat brings it back.
  import { VaultSession } from '../vault/vault.svelte.js';

  const MEET = 'meet';
  /** The locked album for this visit. In memory only, like everything in src/vault/. */
  const vault = new VaultSession();
  /** The section to come back to after a chat. */
  let lastTab = MEET;
</script>

<script>
  // The navigation wrapper around every section of the app: Meet (discovery and Connect), Live Callers, the Wall,
  // the visitor's profile, their compatibility answers and the locked album. src/App.svelte shows it once the
  // visitor is past the entry screen; each section is its own module and fills the stage. The bar sits within thumb reach on phones, across the top on wider screens,
  // and down the left side on short, wide ones (phones on their side), where height is the scarce thing.
  import { tick, untrack } from 'svelte';
  import { fade } from 'svelte/transition';
  import HeartHandshake from '@lucide/svelte/icons/heart-handshake';
  import Lock from '@lucide/svelte/icons/lock';
  import MessagesSquare from '@lucide/svelte/icons/messages-square';
  import PhoneCall from '@lucide/svelte/icons/phone-call';
  import UserRound from '@lucide/svelte/icons/user-round';
  import UsersRound from '@lucide/svelte/icons/users-round';
  import Callers from '../Callers.svelte';
  import { CompatPanel } from '../compat/index.js';
  import Discovery from '../components/Discovery.svelte';
  import Profile from '../Profile.svelte';
  import Vault from '../Vault.svelte';
  import Wall from '../Wall.svelte';
  import { createHubProfileClient } from './demoProfile.js';
  import PersonProfile from './PersonProfile.svelte';
  import TEXT from './hub.json';

  const CALLERS = 'callers';
  const WALL = 'wall';
  const PROFILE = 'profile';
  const COMPAT = 'compat';
  const VAULT = 'vault';
  const SCREEN_FADE_MS = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 200;
  const LABELS = /** @type {Record<string, string>} */ (TEXT.tabs);
  const TITLES = /** @type {Record<string, string>} */ (TEXT.tabTitles);
  /**
   * Every section, in bar order. `demoOnly` sections have no live side yet (profiles need accounts, and the
   * compatibility answers and the album are simulations), so live mode does not offer them.
   */
  const SECTIONS = [
    { id: MEET, icon: UsersRound, demoOnly: false },
    { id: CALLERS, icon: PhoneCall, demoOnly: false },
    { id: WALL, icon: MessagesSquare, demoOnly: false },
    { id: PROFILE, icon: UserRound, demoOnly: true },
    { id: COMPAT, icon: HeartHandshake, demoOnly: true },
    { id: VAULT, icon: Lock, demoOnly: true },
  ];

  /** @type {{ app: import('../lib/session.svelte.js').Midnight, compat: import('../compat/compat.svelte.js').Compat }} */
  let { app, compat } = $props();

  let chosen = $state(lastTab);
  /** @type {string | null} the simulated person whose full profile covers discovery */
  let viewingId = $state(null);
  /** @type {HTMLElement | null} the card control that opened it, so closing puts focus back there */
  let opener = null;
  // On this device only (IndexedDB), like the rest of the demo
  const profileClient = createHubProfileClient(untrack(() => app));

  const sections = $derived(SECTIONS.filter((section) => app.demo || !section.demoOnly));
  // A section that is not offered in this mode falls back to Meet
  const tab = $derived(sections.some((section) => section.id === chosen) ? chosen : MEET);
  const index = $derived(sections.findIndex((section) => section.id === tab));
  // Someone who left discovery (passed, filtered out, no longer the demo) takes their open profile with them
  const viewed = $derived(tab === MEET ? app.profiles.find((profile) => profile.id === viewingId) ?? null : null);

  /** @param {string} id */
  function go(id) {
    // A search in flight belongs to Meet; leaving the section ends it rather than matching behind another screen
    if (tab === MEET && id !== MEET) app.cancel();
    viewingId = null;
    chosen = id;
    lastTab = id;
  }

  /** @param {string} id a discovery card asked for its person's full profile */
  function openProfile(id) {
    opener = /** @type {HTMLElement | null} */ (document.activeElement);
    viewingId = id;
  }

  /** Back to discovery, on the same card, with focus where it was. */
  async function closeProfile() {
    viewingId = null;
    // Discovery is inert until the profile is gone, and an inert control cannot take focus
    await tick();
    opener?.focus({ preventScroll: true });
    opener = null;
  }
</script>

<div class="hub h-full min-h-0 w-full">
  <nav aria-label={TEXT.nav} class="hub-nav relative z-10 flex min-h-0 min-w-0 bg-app" style:--hub-count={sections.length} style:--hub-index={index}>
    <!-- Slides to the current section -->
    <span aria-hidden="true" class="hub-thumb pointer-events-none absolute bg-neon-red transition-transform duration-300 ease-spring"></span>
    {#each sections as section (section.id)}
      {@const current = section.id === tab}
      {@const Icon = section.icon}
      <button type="button" onclick={() => go(section.id)} aria-current={current ? 'page' : undefined} title={TITLES[section.id]}
        class="hub-tab flex min-h-0 min-w-0 flex-1 items-center justify-center px-1 text-xs font-semibold transition-[transform,color,background-color] duration-200 ease-spring hover:bg-card-hover active:scale-95 tv:text-2xl {current ? 'text-ink' : 'text-ink-muted hover:text-ink'}">
        <Icon class="size-4 shrink-0 transition-colors duration-200 tv:size-8 {current ? 'text-neon-red' : ''}" aria-hidden="true" />
        <span class="hub-label truncate">{LABELS[section.id]}</span>
      </button>
    {/each}
  </nav>

  <!-- Sections share one cell, so they cross-fade without the layout moving -->
  <div class="hub-stage relative grid min-h-0 min-w-0 grid-cols-1 grid-rows-1 overflow-hidden">
    {#key tab}
      <div class="col-start-1 row-start-1 min-h-0 min-w-0" inert={viewed !== null} transition:fade={{ duration: SCREEN_FADE_MS }}>
        {#if tab === CALLERS}
          <Callers demo={app.demo} onMatched={(match) => app.join(match)} />
        {:else if tab === WALL}
          <Wall demo={app.demo} />
        {:else if tab === PROFILE}
          <Profile client={profileClient} onchange={(profile) => app.rename(profile.name)} />
        {:else if tab === COMPAT}
          <CompatPanel {compat} people={app.profiles} />
        {:else if tab === VAULT}
          <Vault {vault} matches={app.matches} onclose={() => go(MEET)} onremove={(id) => app.unmatch(id)} onblock={(id) => app.pass(id)} />
        {:else}
          <Discovery {app} onprofile={openProfile} />
        {/if}
      </div>
    {/key}
    <!-- A person's full profile lies over discovery, which stays mounted beneath: closing it returns to the same card -->
    {#if viewed}
      <div class="relative z-10 col-start-1 row-start-1 min-h-0 min-w-0" transition:fade={{ duration: SCREEN_FADE_MS }}>
        <PersonProfile person={viewed} client={profileClient} {compat} onback={closeProfile} />
      </div>
    {/if}
  </div>
</div>

<style>
  /* Three arrangements of the same two boxes. Plain CSS because the later rule must win where two of them
     overlap (a short, wide window is both), which stacked Tailwind variants do not promise. */
  .hub {
    display: grid;
    grid-template: 'stage' minmax(0, 1fr) 'nav' auto / minmax(0, 1fr);
  }

  .hub-nav {
    grid-area: nav;
    height: 3rem;
    border-top: 1px solid var(--color-line);
  }

  .hub-stage {
    grid-area: stage;
  }

  .hub-thumb {
    top: -1px;
    left: 0;
    width: calc(100% / var(--hub-count));
    height: 2px;
    transform: translateX(calc(var(--hub-index) * 100%));
  }

  /* Phones in portrait: icons over small labels, so six sections still fit 320px */
  .hub-tab {
    flex-direction: column;
    gap: 0.25rem;
  }

  .hub-label {
    max-width: 100%;
    font-size: 0.625rem;
    line-height: 1;
  }

  /* Tablets and up: across the top, icon beside label */
  @media (min-width: 768px) {
    .hub {
      grid-template: 'nav' auto 'stage' minmax(0, 1fr) / minmax(0, 1fr);
    }

    .hub-nav {
      height: 2.75rem;
      border-top: 0;
      border-bottom: 1px solid var(--color-line);
    }

    .hub-thumb {
      top: auto;
      bottom: -1px;
    }

    .hub-tab {
      flex-direction: row;
      gap: 0.5rem;
    }

    .hub-label {
      font-size: inherit;
    }
  }

  /* TVs: a bar sized for a remote and a sofa */
  @media (min-width: 1920px) and (min-height: 1000px) {
    .hub-nav {
      height: 5.5rem;
    }

    .hub-thumb {
      height: 4px;
    }

    .hub-tab {
      gap: 1rem;
    }
  }

  /* Short and wide (phones on their side): down the left edge, icons only, so no height is spent on it */
  @media (min-width: 560px) and (max-height: 640px) {
    .hub {
      grid-template: 'nav stage' minmax(0, 1fr) / auto minmax(0, 1fr);
    }

    .hub-nav {
      flex-direction: column;
      width: 3rem;
      height: auto;
      border-top: 0;
      border-bottom: 0;
      border-right: 1px solid var(--color-line);
    }

    .hub-thumb {
      top: 0;
      right: -1px;
      bottom: auto;
      left: auto;
      width: 2px;
      height: calc(100% / var(--hub-count));
      transform: translateY(calc(var(--hub-index) * 100%));
    }

    .hub-label {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .hub-thumb {
      transition: none;
    }
  }
</style>
