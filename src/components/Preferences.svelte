<script>
  // What you are looking for. Where and How are free and go to the live server; Who is premium and only ever
  // simulated inside the demo.
  import Crown from '@lucide/svelte/icons/crown';
  import Lock from '@lucide/svelte/icons/lock';
  import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
  import Segmented from './Segmented.svelte';
  import { GENDERS, MODES, SCOPES } from '../lib/matching.js';
  import TEXT from './text.json';

  const SECTION_CLASS = 'flex flex-col gap-2 border-b border-line p-3 short:gap-1.5 short:p-2.5 tallscreen:border-b-0 tallscreen:border-r tv:gap-4 tv:p-6';
  const TITLE_CLASS = 'flex items-center justify-between gap-2 text-xs font-bold uppercase tracking-widest text-ink tv:text-lg';
  const TAG_CLASS = 'border px-1.5 py-0.5 text-[10px] font-bold tracking-wider tv:text-sm';
  const HINT_CLASS = 'text-[11px] leading-relaxed text-ink-faint tv:text-base';
  const SCOPE_NEEDS = /** @type {Record<string, 'city' | 'country' | undefined>} */ ({ city: 'city', country: 'country' });

  /** @type {{ app: import('../lib/session.svelte.js').Midnight }} */
  let { app } = $props();

  const scopes = $derived(SCOPES.map((value) => {
    const needs = SCOPE_NEEDS[value];
    return { value, label: /** @type {Record<string, string>} */ (TEXT.scopes)[value], disabled: app.demo && Boolean(needs) && !app.me[/** @type {'city' | 'country'} */ (needs)] };
  }));
  const modes = MODES.map((value) => ({ value, label: /** @type {Record<string, string>} */ (TEXT.modes)[value] }));
  const genders = GENDERS.map((value) => ({ value, label: /** @type {Record<string, string>} */ (TEXT.genders)[value] }));
  const premiumOn = $derived(app.demo && app.demoState.premium);
  const touched = $derived(app.demoState.liked.length > 0 || app.demoState.passed.length > 0 || app.demoState.premium);
</script>

<div class="grid grid-cols-1 tallscreen:grid-cols-3">
  <section class={SECTION_CLASS}>
    <h3 class={TITLE_CLASS}>{TEXT.scopeTitle}<span class="{TAG_CLASS} border-line text-ink-muted">{TEXT.free}</span></h3>
    <Segmented label={TEXT.scopeTitle} value={app.prefs.scope} options={scopes} onchange={(scope) => app.setPrefs({ scope })} />
    {#if scopes.some((scope) => scope.disabled)}
      <p class={HINT_CLASS}>{TEXT.scopeNeedsPlace}</p>
    {:else if !app.demo && (!app.me.city || !app.me.country)}
      <p class={HINT_CLASS}>{TEXT.scopeApproximate}</p>
    {/if}
  </section>

  <section class={SECTION_CLASS}>
    <h3 class={TITLE_CLASS}>{TEXT.modeTitle}<span class="{TAG_CLASS} border-line text-ink-muted">{TEXT.free}</span></h3>
    <Segmented label={TEXT.modeTitle} value={app.prefs.mode} options={modes} onchange={(mode) => app.setPrefs({ mode })} />
  </section>

  <section class={SECTION_CLASS}>
    <h3 class={TITLE_CLASS}>
      {TEXT.genderTitle}
      <span class="{TAG_CLASS} flex items-center gap-1 border-demo bg-demo-soft text-demo">
        {#if app.demo}<Crown class="size-3 tv:size-4" aria-hidden="true" />{:else}<Lock class="size-3 tv:size-4" aria-hidden="true" />{/if}{TEXT.premium}
      </span>
    </h3>
    {#if app.demo}
      <button type="button" role="switch" aria-checked={premiumOn} onclick={() => app.setDemoState({ premium: !premiumOn })}
        class="flex items-center justify-between gap-3 border border-line bg-app px-2.5 py-2 text-left text-xs font-semibold text-ink transition-colors duration-200 hover:border-line-strong tv:px-4 tv:py-3 tv:text-lg">
        {TEXT.premiumToggle}
        <span aria-hidden="true" class="flex h-4 w-8 shrink-0 items-center border transition-colors duration-200 {premiumOn ? 'border-demo bg-demo-soft' : 'border-line-strong'}">
          <span class="size-3 transition-transform duration-300 ease-spring {premiumOn ? 'translate-x-4 bg-demo' : 'translate-x-0.5 bg-ink-faint'}"></span>
        </span>
      </button>
    {/if}
    <Segmented label={TEXT.genderTitle} value={app.filters.gender} options={genders} disabled={!premiumOn} onchange={(gender) => app.setDemoState({ gender })} />
    <p class={HINT_CLASS}>{app.demo ? TEXT.premiumDemoHint : TEXT.premiumLiveHint}</p>
  </section>

  {#if app.demo}
    <section class="{SECTION_CLASS} border-b-0 tallscreen:col-span-3 tallscreen:flex-row tallscreen:items-center tallscreen:border-r-0 tallscreen:border-t">
      <button type="button" disabled={!touched} onclick={() => app.setDemoState({ liked: [], passed: [], premium: false, gender: GENDERS[0] })}
        class="flex items-center justify-center gap-2 border border-line px-3 py-2 text-xs font-semibold text-ink-muted transition-[transform,color,border-color] duration-200 ease-spring hover:border-line-strong hover:text-ink active:scale-95 disabled:opacity-40 tv:px-5 tv:py-3 tv:text-lg">
        <RotateCcw class="size-3.5 tv:size-5" aria-hidden="true" />{TEXT.resetDemo}
      </button>
      <p class={HINT_CLASS}>{TEXT.resetDemoHint}</p>
    </section>
  {/if}
</div>
