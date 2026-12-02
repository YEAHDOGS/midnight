<script>
  // The 18+ gate: the first screen of Midnight, ahead of the profile form. It asks for a date of birth and an
  // explicit yes to the Terms, Privacy notice and Community rules. Under 18 ends here.
  import Ban from '@lucide/svelte/icons/ban';
  import ShieldCheck from '@lucide/svelte/icons/shield-check';
  import { DEMO_ONLY } from './demoOnly.js';
  import { MIN_AGE, ageOn, parseBirth } from './gate.js';
  import TEXT from './legal.json';

  const FIELDS = /** @type {const} */ ([
    { key: 'day', label: TEXT.day, placeholder: TEXT.dayPlaceholder, length: 2, autocomplete: 'bday-day' },
    { key: 'month', label: TEXT.month, placeholder: TEXT.monthPlaceholder, length: 2, autocomplete: 'bday-month' },
    { key: 'year', label: TEXT.year, placeholder: TEXT.yearPlaceholder, length: 4, autocomplete: 'bday-year' },
  ]);
  const INPUT_CLASS = 'w-full min-w-0 border-0 bg-card px-3 py-2.5 text-center text-sm tabular-nums text-ink placeholder:text-ink-faint transition-colors duration-200 focus:bg-card-hover short:py-1.5 tv:px-5 tv:py-4 tv:text-2xl';
  const LINK_CLASS = 'font-semibold text-ink underline decoration-neon-red underline-offset-2 transition-colors duration-200 hover:text-neon-red';

  /** @type {{ denied: boolean, onAccept: () => void, onDeny: () => void, onRead: (tab: string) => void }} */
  let { denied, onAccept, onDeny, onRead } = $props();

  let birth = $state({ day: '', month: '', year: '' });
  let agreed = $state(false);
  let invalid = $state(false);

  const complete = $derived(agreed && FIELDS.every((field) => birth[field.key].trim().length > 0));

  /** @param {SubmitEvent} event */
  function submit(event) {
    event.preventDefault();
    if (!complete) return;
    const date = parseBirth(birth.day, birth.month, birth.year);
    invalid = !date;
    if (!date) return;
    if (ageOn(date) < MIN_AGE) return onDeny();
    onAccept();
  }
</script>

<div class="relative h-full min-h-0 touch-pan-y overflow-y-auto">
  <!-- Moonlit glow, as behind the app -->
  <div aria-hidden="true" class="pointer-events-none absolute inset-0 bg-radial-[ellipse_at_top_right] from-neon-red/8 to-transparent to-50%"></div>

  <div class="relative mx-auto grid min-h-full w-full max-w-7xl grid-cols-1 content-center gap-6 p-4 sm:grid-cols-2 sm:items-center sm:gap-10 sm:p-8 short:gap-3 short:p-3 tallscreen:grid-cols-1 tv:max-w-none tv:gap-24 tv:p-24 ultrawide:max-w-none ultrawide:px-[10vw]">
    <!-- Notice -->
    <div class="flex min-w-0 flex-col gap-3 short:gap-1.5 tv:gap-8">
      <p class="reveal flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-ink-muted tv:gap-4 tv:text-xl" style:--reveal-order="0">
        <span class="border border-neon-red px-1.5 py-0.5 text-neon-red tv:px-3 tv:py-1">{TEXT.badge}</span>{TEXT.brand}
      </p>
      <h1 class="reveal font-display text-fluid-hero leading-none tracking-tight text-ink" style:--reveal-order="1">
        {denied ? TEXT.deniedTitle : TEXT.gateTitle}
      </h1>
      <!-- On the smallest windows the badge and headline carry the notice, so the form still fits without scrolling -->
      <p class="reveal max-w-xl text-lg font-light leading-snug text-ink short:text-sm tv:max-w-4xl tv:text-5xl {denied ? '' : 'max-sm:short:hidden'}" style:--reveal-order="2">
        {denied ? TEXT.deniedBody : TEXT.gateLead}
      </p>
      {#if DEMO_ONLY && !denied}
        <p class="reveal max-w-md border-l-2 border-demo pl-3 text-sm leading-relaxed text-ink-muted max-sm:short:hidden tv:max-w-3xl tv:pl-6 tv:text-2xl" style:--reveal-order="3">{TEXT.gateDemo}</p>
      {/if}
    </div>

    {#if denied}
      <div role="alert" class="reveal flex min-w-0 items-start gap-3 border border-line bg-card p-4 short:p-3 tv:gap-6 tv:p-8" style:--reveal-order="3">
        <Ban class="size-5 shrink-0 text-neon-red tv:size-10" aria-hidden="true" />
        <p class="text-sm leading-relaxed text-ink-muted tv:text-2xl">{TEXT.deniedNote}</p>
      </div>
    {:else}
      <form class="reveal flex min-w-0 flex-col gap-3 short:gap-2 tv:gap-6" style:--reveal-order="4" onsubmit={submit} novalidate>
        <fieldset class="flex min-w-0 flex-col gap-1.5 tv:gap-3">
          <legend class="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-ink-faint tv:mb-3 tv:text-xl">{TEXT.birthLegend}</legend>
          <div class="grid grid-cols-[1fr_1fr_1.4fr] gap-px border bg-line transition-colors duration-200 {invalid ? 'border-neon-red' : 'border-line'}">
            {#each FIELDS as field (field.key)}
              <input class={INPUT_CLASS} bind:value={birth[field.key]} oninput={() => (invalid = false)} inputmode="numeric" maxlength={field.length}
                autocomplete={field.autocomplete} enterkeyhint="go" placeholder={field.placeholder} aria-label={field.label} aria-invalid={invalid} />
            {/each}
          </div>
          <!-- Hint and error share one line, so the form never moves -->
          <p class="text-xs leading-relaxed tv:text-xl {invalid ? 'text-neon-red' : 'text-ink-faint'}" aria-live="polite">{invalid ? TEXT.invalidDate : TEXT.birthWhy}</p>
        </fieldset>

        <div class="flex items-start gap-2.5 text-sm leading-snug text-ink-muted tv:gap-5 tv:text-2xl">
          <input id="gate-agree" type="checkbox" bind:checked={agreed} class="mt-0.5 size-5 shrink-0 accent-neon-red tv:size-8" />
          <span>
            <label for="gate-agree">{TEXT.acceptBefore}</label>
            <button type="button" class={LINK_CLASS} onclick={() => onRead('terms')}>{TEXT.acceptTerms}</button>,
            <button type="button" class={LINK_CLASS} onclick={() => onRead('privacy')}>{TEXT.acceptPrivacy}</button>
            {TEXT.acceptAnd}
            <button type="button" class={LINK_CLASS} onclick={() => onRead('rules')}>{TEXT.acceptRules}</button>.
          </span>
        </div>

        <button type="submit" disabled={!complete}
          class="flex min-w-0 items-center justify-center gap-2 border border-neon-red bg-neon-red px-3 py-3 text-sm font-bold text-accent-ink transition-[transform,background-color,opacity] duration-200 ease-spring hover:bg-neon-red-hover active:scale-95 disabled:opacity-40 short:py-2 tv:gap-4 tv:px-6 tv:py-5 tv:text-2xl">
          <ShieldCheck class="size-5 shrink-0 tv:size-8" aria-hidden="true" />{TEXT.enter}
        </button>
      </form>
    {/if}
  </div>
</div>
