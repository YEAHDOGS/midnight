<script>
  // One choice question (pick one, pick several, or a rating) with its privacy switches.
  import { FIELDS, KIND_MULTI, KIND_RATING, RATING_LIMIT } from './fields.js';
  import { fieldLabel, fieldOptions } from './labels.js';
  import PrivacySwitches from './PrivacySwitches.svelte';

  const CHIP_CLASS = 'border py-1.5 font-semibold transition-[transform,color,background-color,border-color] duration-200 ease-spring active:scale-95 tv:py-3 tv:text-lg';
  const CHIP_SIZE_CLASS = 'px-2 text-xs tv:px-4';
  // Five ratings share one row down to a 320px window
  const RATING_SIZE_CLASS = 'truncate px-0.5 text-[11px]';
  const CHIP_OFF_CLASS = 'border-line text-ink-muted hover:border-line-strong hover:text-ink';
  const CHIP_ON_CLASS = 'border-neon-red bg-neon-red text-accent-ink';
  // A chosen hard limit reads as a stop, not as a preference
  const CHIP_LIMIT_CLASS = 'border-neon-red bg-neon-red-soft text-neon-red';

  /** @type {{ compat: import('./compat.svelte.js').Compat, id: string, hint?: string }} */
  let { compat, id, hint = '' } = $props();

  const def = $derived(FIELDS[id]);
  const label = $derived(fieldLabel(id));
  const options = $derived(fieldOptions(id));
  const field = $derived(compat.profile.fields[id]);
  const multi = $derived(def.kind === KIND_MULTI);
  const rating = $derived(def.kind === KIND_RATING);
  const chosen = $derived(/** @type {string[]} */ (field ? [field.value].flat() : []));

  /** @param {string} value pressing a chosen option again clears it */
  function toggle(value) {
    if (multi) compat.setValue(id, chosen.includes(value) ? chosen.filter((other) => other !== value) : [...chosen, value]);
    else compat.setValue(id, chosen.includes(value) ? undefined : value);
  }
</script>

<div class="flex flex-col gap-2 border-b border-r border-line p-3 short:gap-1.5 short:p-2.5 tv:gap-4 tv:p-6">
  <div class="flex items-start justify-between gap-2">
    <h4 id="compat-{id}" class="min-w-0 text-xs font-bold text-ink tv:text-xl">{label}</h4>
    <PrivacySwitches {label} {field} onchange={(change) => compat.setPrivacy(id, change)} />
  </div>
  <div role="group" aria-labelledby="compat-{id}" class={rating ? 'grid grid-cols-5 gap-1' : 'flex flex-wrap gap-1'}>
    {#each options as option (option.value)}
      {@const on = chosen.includes(option.value)}
      <button type="button" aria-pressed={on} onclick={() => toggle(option.value)} title={rating ? option.label : undefined}
        class="{CHIP_CLASS} {rating ? RATING_SIZE_CLASS : CHIP_SIZE_CLASS} {on ? (option.value === RATING_LIMIT ? CHIP_LIMIT_CLASS : CHIP_ON_CLASS) : CHIP_OFF_CLASS}">
        {rating ? /** @type {any} */ (option).short : option.label}
      </button>
    {/each}
  </div>
  {#if hint}<p class="text-[11px] leading-relaxed text-ink-faint tv:text-base">{hint}</p>{/if}
</div>
