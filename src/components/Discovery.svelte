<script>
  // The main screen: preferences (a side rail, or a bottom sheet on narrow screens), the carousel of people, and
  // the one Connect button. Connecting, nobody-home and error states cover the carousel without moving anything.
  import { fade } from 'svelte/transition';
  import CloudOff from '@lucide/svelte/icons/cloud-off';
  import FlaskConical from '@lucide/svelte/icons/flask-conical';
  import MoonStar from '@lucide/svelte/icons/moon-star';
  import Radio from '@lucide/svelte/icons/radio';
  import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal';
  import UserSearch from '@lucide/svelte/icons/user-search';
  import X from '@lucide/svelte/icons/x';
  import Carousel from './Carousel.svelte';
  import EmptyState from './EmptyState.svelte';
  import Preferences from './Preferences.svelte';
  import TEXT from './text.json';

  const FADE_MS = 200;
  const GLOBAL_SCOPE = 'global';
  const ACTION_CLASS = 'flex items-center justify-center gap-2 border border-line px-3 py-2 text-xs font-semibold text-ink transition-[transform,border-color,background-color] duration-200 ease-spring hover:border-line-strong hover:bg-card-hover active:scale-95 tv:px-6 tv:py-4 tv:text-xl';
  const PRIMARY_ACTION_CLASS = 'flex items-center justify-center gap-2 border border-neon-red bg-neon-red px-3 py-2 text-xs font-bold text-accent-ink transition-[transform,background-color] duration-200 ease-spring hover:bg-neon-red-hover active:scale-95 tv:px-6 tv:py-4 tv:text-xl';
  const PANEL_ID = 'preferences-panel';

  /** @type {{ app: import('../lib/session.svelte.js').Midnight, onprofile: (id: string) => void }} onprofile: a card asked for its person's full profile */
  let { app, onprofile } = $props();

  // Narrow screens only: the preferences sheet. From the rail breakpoint up the panel is always in view.
  let sheetOpen = $state(false);

  const connecting = $derived(app.phase === 'connecting');
  const selected = $derived(app.profiles.find((profile) => profile.id === app.selectedId) ?? null);
  const canWiden = $derived(app.prefs.scope !== GLOBAL_SCOPE);
  const hint = $derived.by(() => {
    if (!app.demo) {
      return TEXT.hintLive.replace('{scope}', /** @type {Record<string, string>} */ (TEXT.scopes)[app.prefs.scope])
        .replace('{mode}', /** @type {Record<string, string>} */ (TEXT.modes)[app.prefs.mode]);
    }
    if (!selected) return TEXT.hintNone;
    const base = (selected.online ? TEXT.hintSelected : TEXT.hintOffline).replace('{name}', selected.name);
    // Only the coarse band is shown: it says how well you fit without giving away anyone's private answers
    const band = app.fits?.find((fit) => fit.id === selected.id)?.band;
    return band ? TEXT.hintFit.replace('{hint}', base).replace('{band}', /** @type {Record<string, string>} */ (TEXT.fitBands)[band]) : base;
  });

  function widen() {
    app.cancel();
    app.setPrefs({ scope: GLOBAL_SCOPE });
    app.connect();
  }

  /** @param {KeyboardEvent} event Escape backs out of the innermost thing: the sheet, then a search in flight */
  function keydown(event) {
    if (event.key !== 'Escape') return;
    if (sheetOpen) sheetOpen = false;
    else if (connecting) app.cancel();
  }
</script>

<svelte:window onkeydown={keydown} />

<section class="mx-auto grid h-full min-h-0 w-full max-w-7xl grid-cols-1 grid-rows-[auto_minmax(0,1fr)_auto] rail:grid-cols-[minmax(14rem,19rem)_minmax(0,1fr)] rail:border-x rail:border-line tv:max-w-none tv:grid-cols-[30rem_minmax(0,1fr)] ultrawide:max-w-none tallscreen:grid-cols-1 tallscreen:grid-rows-[auto_auto_minmax(0,1fr)_auto]">
  <!-- What this screen is showing: simulated people, or the live service -->
  <p class="col-span-full row-start-1 flex items-center gap-2 border-b border-line px-3 py-1.5 text-[11px] leading-snug short:hidden sm:px-4 tv:px-8 tv:py-4 tv:text-xl {app.demo ? 'bg-demo-soft text-demo' : 'text-ink-muted'}">
    {#if app.demo}<FlaskConical class="size-3.5 shrink-0 tv:size-6" aria-hidden="true" />{:else}<Radio class="size-3.5 shrink-0 text-online tv:size-6" aria-hidden="true" />{/if}
    {app.demo ? TEXT.demoNotice : TEXT.liveNotice}
  </p>

  <!-- Preferences: bottom sheet below the rail breakpoint, side rail above it, a top row on portrait desktops -->
  {#if sheetOpen}
    <button type="button" class="fixed inset-0 z-20 cursor-default bg-scrim rail:hidden" aria-label={TEXT.closePreferences} tabindex="-1"
      transition:fade={{ duration: FADE_MS }} onclick={() => (sheetOpen = false)}></button>
  {/if}
  <aside id={PANEL_ID} aria-label={TEXT.preferences}
    class="fixed inset-x-0 bottom-0 z-30 flex max-h-[85vh] flex-col border-t border-line-strong bg-card transition-[transform,visibility] duration-300 ease-out
      rail:visible rail:static rail:z-auto rail:col-start-1 rail:row-start-2 rail:row-span-2 rail:max-h-none rail:min-h-0 rail:translate-y-0 rail:border-r rail:border-t-0 rail:border-line
      tallscreen:row-span-1 tallscreen:border-b tallscreen:border-r-0
      {sheetOpen ? 'visible translate-y-0' : 'invisible translate-y-full'}">
    <div class="flex items-center justify-between border-b border-line px-3 py-2 rail:hidden">
      <h2 class="text-sm font-bold text-ink">{TEXT.preferences}</h2>
      <button type="button" class="flex size-8 items-center justify-center text-ink-muted transition-transform duration-200 ease-spring hover:text-ink active:scale-90" aria-label={TEXT.closePreferences} onclick={() => (sheetOpen = false)}>
        <X class="size-5" aria-hidden="true" />
      </button>
    </div>
    <div class="min-h-0 flex-1 overflow-y-auto touch-pan-y">
      <Preferences {app} />
    </div>
  </aside>

  <!-- Stage: the carousel, with every other state laid over the same space -->
  <div class="relative row-start-2 min-h-0 min-w-0 overflow-hidden rail:col-start-2 tallscreen:col-start-1 tallscreen:row-start-3">
    {#if app.profiles.length}
      <div class="h-full transition-opacity duration-300 {app.phase === 'idle' ? '' : 'opacity-10'}" inert={app.phase !== 'idle'}>
        <Carousel profiles={app.profiles} selectedId={app.selectedId} liked={app.demoState.liked}
          onselect={(id) => (app.selectedId = id)} onopen={onprofile} onlike={(id) => app.toggleLike(id)} onpass={(id) => app.pass(id)} />
      </div>
    {:else if app.phase === 'idle'}
      <div class="absolute inset-0 flex items-center justify-center p-3" transition:fade={{ duration: FADE_MS }}>
        {#if app.demo}
          <EmptyState icon={UserSearch} title={TEXT.demoEmptyTitle} body={TEXT.demoEmptyBody}>
            {#if canWiden}<button type="button" class={PRIMARY_ACTION_CLASS} onclick={() => app.setPrefs({ scope: GLOBAL_SCOPE })}>{TEXT.widen}</button>{/if}
            <button type="button" class={ACTION_CLASS} onclick={() => app.setDemoState({ liked: [], passed: [], premium: false })}>{TEXT.resetDemo}</button>
          </EmptyState>
        {:else}
          <EmptyState icon={MoonStar} title={TEXT.liveBrowseTitle} body={TEXT.liveBrowseBody}>
            <button type="button" class={ACTION_CLASS} onclick={() => app.enter(app.me, true)}>
              <FlaskConical class="size-4 text-demo tv:size-6" aria-hidden="true" />{TEXT.demo}
            </button>
          </EmptyState>
        {/if}
      </div>
    {/if}

    {#if connecting && app.quiet}
      <!-- Live has no made-up people: when nobody is around it says so, and keeps your place in line -->
      <div class="absolute inset-0 flex items-center justify-center p-3" transition:fade={{ duration: FADE_MS }}>
        <EmptyState icon={MoonStar} title={TEXT.liveEmptyTitle} body={TEXT.liveEmptyBody}>
          {#if canWiden}<button type="button" class={PRIMARY_ACTION_CLASS} onclick={widen}>{TEXT.widen}</button>{/if}
          <button type="button" class={ACTION_CLASS} onclick={() => app.enter(app.me, true)}>
            <FlaskConical class="size-4 text-demo tv:size-6" aria-hidden="true" />{TEXT.demo}
          </button>
          <button type="button" class={ACTION_CLASS} onclick={() => app.cancel()}>{TEXT.stopWaiting}</button>
        </EmptyState>
      </div>
    {:else if connecting}
      <div role="status" class="absolute inset-0 flex flex-col items-center justify-center gap-3 p-3 text-center short:flex-row short:gap-4 short:text-left tv:gap-8" transition:fade={{ duration: FADE_MS }}>
        <div aria-hidden="true" class="relative size-28 shrink-0 short:size-16 tv:size-56">
          <span class="radar-ring absolute inset-0 rounded-full border border-neon-red"></span>
          <span class="radar-ring absolute inset-0 rounded-full border border-neon-red"></span>
          <span class="radar-ring absolute inset-0 rounded-full border border-neon-red"></span>
          <span class="absolute inset-[42%] rounded-full bg-neon-red"></span>
        </div>
        <div class="min-w-0">
          <h2 class="font-display text-fluid-title leading-tight text-ink">{TEXT.connecting}</h2>
          <p class="mt-1 max-w-xs text-xs leading-relaxed text-ink-muted tv:max-w-xl tv:text-xl">{app.demo ? TEXT.connectingDemo : TEXT.connectingLive}</p>
        </div>
      </div>
    {:else if app.phase === 'empty'}
      <div class="absolute inset-0 flex items-center justify-center p-3" transition:fade={{ duration: FADE_MS }}>
        <EmptyState icon={UserSearch} title={app.demo ? TEXT.demoEmptyTitle : TEXT.liveEmptyTitle} body={app.demo ? TEXT.demoEmptyBody : TEXT.liveGoneBody}>
          <button type="button" class={PRIMARY_ACTION_CLASS} onclick={() => app.connect()}>{TEXT.tryAgain}</button>
          {#if canWiden}<button type="button" class={ACTION_CLASS} onclick={widen}>{TEXT.widen}</button>{/if}
          <button type="button" class={ACTION_CLASS} onclick={() => app.cancel()}>{TEXT.back}</button>
        </EmptyState>
      </div>
    {:else if app.phase === 'error'}
      <div class="absolute inset-0 flex items-center justify-center p-3" transition:fade={{ duration: FADE_MS }}>
        <EmptyState alert icon={CloudOff} title={TEXT.errorTitle} body={TEXT.errorBody}>
          <button type="button" class={PRIMARY_ACTION_CLASS} onclick={() => app.connect()}>{TEXT.tryAgain}</button>
          <button type="button" class={ACTION_CLASS} onclick={() => app.cancel()}>{TEXT.back}</button>
        </EmptyState>
      </div>
    {/if}
  </div>

  <!-- The one Connect, within thumb reach. It becomes Cancel while a search is in flight. -->
  <div class="flex items-center gap-2 border-t border-line bg-app row-start-3 px-3 py-2.5 rail:col-start-2 short:py-1.5 sm:px-4 tallscreen:col-start-1 tallscreen:row-start-4 tv:gap-6 tv:px-8 tv:py-6">
    <p class="min-w-0 flex-1 truncate text-xs text-ink-muted tv:text-2xl" aria-live="polite">{hint}</p>
    <button type="button" class="{ACTION_CLASS} size-10 shrink-0 px-0 rail:hidden" aria-label={TEXT.preferences} aria-expanded={sheetOpen} aria-controls={PANEL_ID} onclick={() => (sheetOpen = true)}>
      <SlidersHorizontal class="size-4" aria-hidden="true" />
    </button>
    <button type="button" onclick={() => (connecting ? app.cancel() : app.connect())}
      class="h-10 w-32 shrink-0 border text-sm font-bold uppercase tracking-widest transition-[transform,background-color,color,border-color] duration-200 ease-spring active:scale-95 short:h-9 sm:w-40 tv:h-20 tv:w-72 tv:text-3xl
        {connecting ? 'border-line-strong bg-card text-ink hover:bg-card-hover' : 'border-neon-red bg-neon-red text-accent-ink hover:bg-neon-red-hover'}">
      {connecting ? TEXT.cancel : TEXT.connect}
    </button>
  </div>
</section>
