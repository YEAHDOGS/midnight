<script>
  // The front door: say who and where you are, then go live or launch the demo.
  import { untrack } from 'svelte';
  import FlaskConical from '@lucide/svelte/icons/flask-conical';
  import Radio from '@lucide/svelte/icons/radio';
  import madeByDogs from '../assets/made-by-dogs-small.png';
  import { DEMO_ONLY } from '../gate/demoOnly.js';
  import { MAX_NAME_LENGTH, MAX_PLACE_LENGTH } from '../lib/session.svelte.js';
  import TEXT from './text.json';

  const WEAREDOGS_URL = 'https://dogs.red';
  const CURRENT_YEAR = new Date().getFullYear();
  const INPUT_CLASS = 'w-full min-w-0 border border-line bg-card px-3 py-2.5 text-sm text-ink placeholder:text-ink-faint transition-colors duration-200 hover:border-line-strong focus:border-neon-red short:py-1.5 tv:px-5 tv:py-4 tv:text-2xl';
  const BUTTON_CLASS = 'flex min-w-0 flex-1 items-center justify-center gap-2 border px-3 py-3 text-sm font-bold transition-[transform,background-color,border-color,opacity] duration-200 ease-spring active:scale-95 disabled:opacity-40 short:py-2 tv:gap-4 tv:px-6 tv:py-5 tv:text-2xl';

  /** @type {{ app: import('../lib/session.svelte.js').Midnight }} */
  let { app } = $props();

  // The saved profile only seeds the fields; they are this form's own from then on
  const saved = untrack(() => ({ ...app.me }));
  let name = $state(saved.name);
  let city = $state(saved.city);
  let country = $state(saved.country);

  const canGoLive = $derived(name.trim().length > 0);

  function launchDemo() {
    app.enter({ name: name.trim() || TEXT.demoName, city, country }, true);
  }

  /** @param {SubmitEvent} event Enter in a field takes the form's main action: live, or the demo in a demo-only build */
  function submit(event) {
    event.preventDefault();
    if (DEMO_ONLY) return launchDemo();
    if (canGoLive) app.enter({ name, city, country }, false);
  }
</script>

<div class="flex h-full min-h-0 flex-col">
  <div class="mx-auto grid min-h-0 w-full max-w-7xl flex-1 grid-cols-1 content-center gap-6 overflow-y-auto p-4 touch-pan-y sm:grid-cols-2 sm:items-center sm:gap-10 sm:p-8 short:gap-3 short:p-3 tallscreen:grid-cols-1 tv:max-w-none tv:gap-24 tv:p-24 ultrawide:max-w-none ultrawide:px-[10vw]">
    <!-- Hero -->
    <div class="flex min-w-0 flex-col gap-3 short:gap-1 tv:gap-8">
      <h1 class="reveal font-display text-fluid-hero leading-none tracking-tight text-ink" style:--reveal-order="0">
        {TEXT.brand}<span class="text-neon-red">.</span>
      </h1>
      <p class="reveal max-w-xl text-lg font-light leading-snug text-ink short:text-sm tv:max-w-4xl tv:text-5xl" style:--reveal-order="1">{TEXT.tagline}</p>
      <p class="reveal max-w-md text-sm leading-relaxed text-ink-muted max-sm:short:hidden tv:max-w-3xl tv:text-2xl" style:--reveal-order="2">{TEXT.pitch}</p>
    </div>

    <!-- Profile and the two ways in -->
    <form class="reveal flex min-w-0 flex-col gap-3 short:gap-2 tv:gap-6" style:--reveal-order="3" onsubmit={submit}>
      <div class="grid grid-cols-2 gap-px border border-line bg-line">
        <input class="{INPUT_CLASS} col-span-2 border-0" bind:value={name} maxlength={MAX_NAME_LENGTH} autocomplete="nickname" enterkeyhint="go"
          placeholder={TEXT.nameLabel} aria-label={TEXT.nameLabel} />
        <input class="{INPUT_CLASS} border-0" bind:value={city} maxlength={MAX_PLACE_LENGTH} autocomplete="address-level2"
          placeholder="{TEXT.cityLabel} ({TEXT.optional})" aria-label={TEXT.cityLabel} />
        <input class="{INPUT_CLASS} border-0" bind:value={country} maxlength={MAX_PLACE_LENGTH} autocomplete="country-name"
          placeholder="{TEXT.countryLabel} ({TEXT.optional})" aria-label={TEXT.countryLabel} />
      </div>

      <div class="flex gap-2 tv:gap-6">
        <!-- A demo-only build has one way in: there is no live service behind it -->
        {#if DEMO_ONLY}
          <button type="submit" class="{BUTTON_CLASS} border-neon-red bg-neon-red text-accent-ink hover:bg-neon-red-hover">
            <FlaskConical class="size-5 shrink-0 tv:size-8" aria-hidden="true" />{TEXT.demo}
          </button>
        {:else}
          <button type="submit" disabled={!canGoLive} class="{BUTTON_CLASS} border-neon-red bg-neon-red text-accent-ink hover:bg-neon-red-hover">
            <Radio class="size-5 shrink-0 tv:size-8" aria-hidden="true" />{TEXT.live}
          </button>
          <button type="button" class="{BUTTON_CLASS} border-demo text-ink hover:bg-demo-soft" onclick={launchDemo}>
            <FlaskConical class="size-5 shrink-0 text-demo tv:size-8" aria-hidden="true" />{TEXT.demo}
          </button>
        {/if}
      </div>

      <!-- Both hints keep their line whether or not the name is filled in, so the buttons never move -->
      <p class="text-xs leading-relaxed text-ink-faint short:hidden tv:text-xl">
        {#if DEMO_ONLY}
          <span class="block">{TEXT.demoOnlyHint}</span>
        {:else}
          <span class="transition-opacity duration-300 {canGoLive ? 'opacity-0' : 'opacity-100'}" aria-hidden={canGoLive}>{TEXT.liveHint}</span>
          <span class="block">{TEXT.demoHint}</span>
        {/if}
      </p>
    </form>
  </div>

  <footer class="flex items-center justify-between gap-3 border-t border-line px-4 py-2 text-[10px] tracking-wider text-ink-faint sm:px-8 short:hidden tv:px-24 tv:py-5 tv:text-lg">
    <span>&copy; {CURRENT_YEAR} DOGS.</span>
    <a href={WEAREDOGS_URL} target="_blank" rel="noopener noreferrer" class="shrink-0 opacity-70 transition-opacity duration-300 hover:opacity-100 focus-visible:opacity-100">
      <img src={madeByDogs} alt={TEXT.madeBy} width="480" height="159" class="h-6 w-auto sm:h-7 tv:h-12" />
    </a>
  </footer>
</div>
