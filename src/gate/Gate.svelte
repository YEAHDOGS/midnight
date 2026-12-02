<script>
  // The wrapper around the whole app (mounted by src/main.js). Until an adult has accepted the terms it shows
  // the 18+ gate instead of App, so the profile form cannot be reached first. Beneath either one sits the legal
  // bar: the 18+ and demo notice, and the way to the Terms, Privacy notice, Community rules and reporting.
  import { fade } from 'svelte/transition';
  import Flag from '@lucide/svelte/icons/flag';
  import App from '../App.svelte';
  import AgeGate from './AgeGate.svelte';
  import { DEMO_ONLY } from './demoOnly.js';
  import { clearGate, readGate, saveGate } from './gate.js';
  import Legal from './Legal.svelte';
  import TEXT from './legal.json';

  const SCREEN_FADE_MS = 220;
  const SCREEN_CLASS = 'gate-screen col-start-1 row-start-1 min-h-0 min-w-0';
  const REPORT = 'report';
  const LINKS = Object.entries(TEXT.links);

  let gate = $state(readGate());
  /** @type {string | null} the open legal document, or null */
  let reading = $state(null);

  const accepted = $derived(gate.status === 'accepted');

  function withdraw() {
    clearGate();
    reading = null;
    gate = { status: 'open', at: 0 };
  }
</script>

<div class="gate grid h-dvh max-h-dvh w-full grid-cols-1 grid-rows-[minmax(0,1fr)_auto] overflow-hidden bg-app text-ink">
  {#if accepted}
    <div class={SCREEN_CLASS} transition:fade={{ duration: SCREEN_FADE_MS }}>
      <App />
    </div>
  {:else}
    <main class={SCREEN_CLASS} transition:fade={{ duration: SCREEN_FADE_MS }}>
      <AgeGate denied={gate.status === 'denied'} onAccept={() => (gate = saveGate('accepted'))} onDeny={() => (gate = saveGate('denied'))}
        onRead={(tab) => (reading = tab)} />
    </main>
  {/if}

  <footer class="relative z-10 col-start-1 row-start-2 flex h-8 items-center justify-between gap-3 border-t border-line bg-app px-3 text-[11px] text-ink-muted sm:px-4 short:h-7 tv:h-16 tv:px-8 tv:text-xl">
    <p class="flex min-w-0 items-center gap-2 tv:gap-4">
      <span class="shrink-0 border border-neon-red px-1 font-bold leading-tight text-neon-red tv:px-2">{TEXT.badge}</span>
      <span class="shrink-0 font-semibold text-ink max-sm:sr-only">{TEXT.adultsOnly}</span>
      {#if DEMO_ONLY}
        <span class="shrink-0 font-semibold text-demo">{TEXT.noticeDemoShort}</span>
        <span class="truncate max-lg:hidden">{TEXT.noticeDemo}</span>
      {:else}
        <span class="truncate max-sm:hidden">{TEXT.noticeLive}</span>
      {/if}
    </p>
    <nav aria-label={TEXT.legalNav} class="flex shrink-0 items-center tv:gap-3">
      {#each LINKS as [tab, label] (tab)}
        <button type="button" onclick={() => (reading = tab)}
          class="flex h-7 items-center gap-1 px-1.5 font-semibold transition-[transform,color] duration-200 ease-spring hover:text-ink active:scale-95 sm:px-2 short:h-6 tv:h-12 tv:gap-2 tv:px-4">
          {#if tab === REPORT}<Flag class="size-3 shrink-0 tv:size-5" aria-hidden="true" />{/if}{label}
        </button>
      {/each}
    </nav>
  </footer>
</div>

<Legal tab={reading} acceptedAt={accepted ? gate.at : 0} onTab={(tab) => (reading = tab)} onClose={() => (reading = null)} onWithdraw={withdraw} />

<style>
  /* h-dvh needs Chrome 108+; older app-tier browsers (see APP_CSS_TARGET) fall back to vh to still fill the screen */
  @supports not (height: 100dvh) {
    .gate {
      height: 100vh;
      max-height: 100vh;
    }
  }

  /* App sizes its <main> to the whole viewport; inside the wrapper it fills the row above the legal bar instead */
  .gate-screen > :global(main) {
    height: 100%;
    max-height: 100%;
  }
</style>
