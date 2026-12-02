<script>
  // The shell: a slim top bar that always says Demo or Live, with the entry screen or the hub (src/shell/Hub.svelte:
  // discovery and every other section) beneath it, and the full-screen chat over both. Screens share grid cells,
  // so they cross-fade without the layout moving.
  import { fade } from 'svelte/transition';
  import FlaskConical from '@lucide/svelte/icons/flask-conical';
  import LogOut from '@lucide/svelte/icons/log-out';
  import Radio from '@lucide/svelte/icons/radio';
  import UserRound from '@lucide/svelte/icons/user-round';
  import logo from './assets/dogs-logo-cropped.png';
  import Chat from './Chat.svelte';
  import { Compat } from './compat/compat.svelte.js';
  import Entry from './components/Entry.svelte';
  import TEXT from './components/text.json';
  import { Midnight } from './lib/session.svelte.js';
  import Hub from './shell/Hub.svelte';
  import { connectLive } from './shell/liveGateway.js';

  const SCREEN_FADE_MS = 220;
  const SCREEN_CLASS = 'col-start-1 row-start-2 min-h-0 min-w-0';
  // City stand-ins for simulated profiles moved to the visitor's country (matching.js localize)
  const DEMO_PLACES = { somewhere: 'Somewhere in {country}', elsewhere: 'Elsewhere in {country}' };

  // The visitor's compatibility answers, kept on this device. Demo matching filters and ranks by the ones they
  // switched on for matching; the hub's Fit section edits them.
  const compat = new Compat();
  const app = new Midnight(connectLive, DEMO_PLACES, compat);

  const inChat = $derived(app.phase === 'chat' && app.person);
</script>

<main class="relative grid h-dvh max-h-dvh w-full grid-cols-1 grid-rows-[auto_minmax(0,1fr)] overflow-hidden bg-app text-ink">
  <!-- Moonlit glows behind everything -->
  <div aria-hidden="true" class="pointer-events-none absolute inset-0 bg-radial-[ellipse_at_top_right] from-neon-red/8 to-transparent to-50%"></div>
  <div aria-hidden="true" class="pointer-events-none absolute inset-0 bg-radial-[ellipse_at_bottom_left] from-neon-red/3 to-transparent to-50%"></div>

  <header class="relative z-10 col-start-1 row-start-1 flex h-12 items-center justify-between gap-2 border-b border-line px-3 sm:px-4 short:h-10 tv:h-24 tv:px-8">
    <div class="flex min-w-0 items-center gap-2 tv:gap-5">
      <img src={logo} alt="DOGS" class="size-7 shrink-0 object-contain transition-transform duration-500 hover:rotate-12 short:size-6 tv:size-14" />
      <span class="truncate font-display text-lg leading-none tracking-wide text-ink tv:text-5xl">{TEXT.brand}</span>
    </div>

    <!-- Reserved even on the entry screen, so the bar never changes height -->
    <div class="flex min-w-0 items-center gap-2 tv:gap-5">
      {#if app.entered}
        <span class="flex shrink-0 items-center gap-1.5 border px-2 py-1 text-[11px] font-bold uppercase tracking-wider tv:px-4 tv:py-2 tv:text-xl {app.demo ? 'border-demo bg-demo-soft text-demo' : 'border-online bg-online-soft text-online'}"
          transition:fade={{ duration: SCREEN_FADE_MS }}>
          {#if app.demo}<FlaskConical class="size-3.5 tv:size-6" aria-hidden="true" />{:else}<Radio class="size-3.5 tv:size-6" aria-hidden="true" />{/if}
          {app.demo ? TEXT.demoPill : TEXT.livePill}
        </span>
        {#if !inChat}
          <button type="button" onclick={() => app.exit()} transition:fade={{ duration: SCREEN_FADE_MS }}
            class="flex min-w-0 items-center gap-1.5 border border-line px-2 py-1 text-[11px] font-semibold text-ink-muted transition-[transform,color,border-color] duration-200 ease-spring hover:border-line-strong hover:text-ink active:scale-95 tv:px-4 tv:py-2 tv:text-xl"
            aria-label={app.demo ? TEXT.exitDemo : `${TEXT.editProfile}: ${app.me.name}`}>
            {#if app.demo}<LogOut class="size-3.5 shrink-0 tv:size-6" aria-hidden="true" />{:else}<UserRound class="size-3.5 shrink-0 tv:size-6" aria-hidden="true" />{/if}
            <span class="truncate max-sm:sr-only">{app.demo ? TEXT.exitDemo : app.me.name}</span>
          </button>
        {/if}
      {/if}
    </div>
  </header>

  {#if !app.entered}
    <div class="{SCREEN_CLASS} relative" transition:fade={{ duration: SCREEN_FADE_MS }}>
      <Entry {app} />
    </div>
  {:else if inChat}
    <!-- Chat is a full-screen view with its own top bar, so it covers the shell's -->
    <div class="relative z-20 col-start-1 row-span-2 row-start-1 min-h-0 min-w-0 overflow-hidden" transition:fade={{ duration: SCREEN_FADE_MS }}>
      <Chat person={app.person} onLeave={() => app.leave()} demo={app.demo} session={app.session} />
    </div>
  {:else}
    <div class="{SCREEN_CLASS} relative" transition:fade={{ duration: SCREEN_FADE_MS }}>
      <Hub {app} {compat} />
    </div>
  {/if}
</main>

<style>
  /* h-dvh needs Chrome 108+; older app-tier browsers (see APP_CSS_TARGET) fall back to vh to still fill the screen */
  @supports not (height: 100dvh) {
    main {
      height: 100vh;
      max-height: 100vh;
    }
  }
</style>
