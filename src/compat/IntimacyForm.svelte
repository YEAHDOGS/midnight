<script>
  // The optional intimacy and consent questionnaire. Shut behind an adult opt-in; closing it withdraws the whole
  // section from matching and from public view in one press.
  import ShieldCheck from '@lucide/svelte/icons/shield-check';
  import ChoiceField from './ChoiceField.svelte';
  import { ACTIVITY_FIELDS, RATING_LIMIT, SECTION_INTIMACY } from './fields.js';
  import { INTIMACY_GROUPS, INTIMACY_QUESTIONS } from './labels.js';
  import SectionTools from './SectionTools.svelte';
  import TEXT from './text.json';

  const GRID_CLASS = 'grid grid-cols-1 rail:grid-cols-2 lg:grid-cols-3 tallscreen:grid-cols-2 ultrawide:grid-cols-4';

  /** @type {{ compat: import('./compat.svelte.js').Compat }} */
  let { compat } = $props();

  let adult = $state(false);

  // A hard limit left out of matching protects nobody, so say so
  const unguardedLimit = $derived(ACTIVITY_FIELDS.some((id) => compat.profile.fields[id]?.value === RATING_LIMIT && !compat.profile.fields[id].match));
</script>

{#if !compat.intimacyOpen}
  <div class="mx-auto flex max-w-xl flex-col gap-3 p-4 short:gap-2 short:p-3 tv:max-w-4xl tv:gap-6 tv:p-10">
    <h3 class="flex items-center gap-2 font-display text-fluid-title leading-tight text-ink">
      <ShieldCheck class="size-5 shrink-0 text-neon-red tv:size-9" aria-hidden="true" />{TEXT.gateTitle}
    </h3>
    <p class="text-xs leading-relaxed text-ink-muted tv:text-xl">{TEXT.gateBody}</p>
    <p class="text-[11px] leading-relaxed text-demo tv:text-lg">{TEXT.gateDemo}</p>
    <label class="flex items-center gap-2 text-xs font-semibold text-ink tv:text-xl">
      <input type="checkbox" bind:checked={adult} class="size-4 accent-neon-red tv:size-7" />{TEXT.gateAdult}
    </label>
    <button type="button" disabled={!adult} onclick={() => compat.setIntimacy(true, adult)}
      class="self-start bg-neon-red px-4 py-2 text-xs font-bold text-accent-ink transition-[transform,background-color,opacity] duration-200 ease-spring hover:bg-neon-red-hover active:scale-95 disabled:opacity-35 tv:px-8 tv:py-4 tv:text-xl">
      {TEXT.gateOpen}
    </button>
  </div>
{:else}
  <SectionTools {compat} section={SECTION_INTIMACY}>
    {#snippet children(buttonClass)}
      <button type="button" class={buttonClass} title={TEXT.intimacyCloseHint} onclick={() => compat.setIntimacy(false)}>{TEXT.intimacyClose}</button>
    {/snippet}
  </SectionTools>
  {#if unguardedLimit}
    <p role="status" class="border-b border-neon-red bg-neon-red-soft px-3 py-2 text-[11px] leading-relaxed text-ink tv:px-6 tv:py-4 tv:text-lg">{TEXT.limitWarning}</p>
  {/if}
  {#each INTIMACY_GROUPS as group (group.id)}
    <section aria-labelledby="compat-group-{group.id}">
      <div class="flex flex-col gap-1 border-b border-line bg-app p-3 short:p-2.5 tv:gap-3 tv:p-6">
        <h3 id="compat-group-{group.id}" class="text-xs font-bold uppercase tracking-widest text-ink tv:text-lg">{group.title}</h3>
        <p class="text-[11px] leading-relaxed text-ink-faint tv:text-base">{group.hint}</p>
      </div>
      <div class={GRID_CLASS}>
        {#each INTIMACY_QUESTIONS.filter((question) => question.group === group.id) as question (question.id)}
          <ChoiceField {compat} id={question.id} hint={question.hint} />
        {/each}
      </div>
    </section>
  {/each}
{/if}
