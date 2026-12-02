<script>
  // Demo matches: synthetic people, filtered and ranked against the visitor's answers. Each row shows a coarse
  // band, the public reasons behind it, and what that person shares publicly. Private answers never reach here.
  import FlaskConical from '@lucide/svelte/icons/flask-conical';
  import { fieldLabel, valueLabels } from './labels.js';
  import { BAND_GOOD, BAND_HIGH, REASON_INTEREST } from './match.js';
  import PublicFields from './PublicFields.svelte';
  import TEXT from './text.json';

  const BAND_LABELS = /** @type {Record<string, string>} */ (TEXT.bands);
  const REASON_LABELS = /** @type {Record<string, string>} */ (TEXT.reasons);
  const STRONG_BANDS = [BAND_HIGH, BAND_GOOD];

  /** @type {{ compat: import('./compat.svelte.js').Compat, people: { id: string, name: string }[] }} */
  let { compat, people } = $props();

  const ranked = $derived(compat.rankDemo(people.map((person) => person.id)).map((match) => ({
    ...match,
    name: people.find((person) => person.id === match.id)?.name ?? match.id,
    view: compat.demoPublic(match.id),
  })));
  const nothingOn = $derived(!Object.values(compat.profile.fields).some((field) => field.match));

  /** @param {import('./match.js').Reason} reason an interest names its field; everything else names the shared answers */
  const reasonText = (reason) => `${REASON_LABELS[reason.code]}: ${reason.code === REASON_INTEREST ? fieldLabel(reason.field) : valueLabels(reason.field, reason.values).join(', ')}`;
</script>

<p class="border-b border-line p-3 text-[11px] leading-relaxed text-ink-faint short:p-2.5 tv:p-6 tv:text-base">{TEXT.matchesHint}</p>
{#if nothingOn}
  <p role="status" class="border-b border-demo bg-demo-soft px-3 py-2 text-[11px] leading-relaxed text-ink tv:px-6 tv:py-4 tv:text-lg">{TEXT.matchesNothingOn}</p>
{/if}

{#if !ranked.length}
  <p class="p-4 text-xs text-ink-muted tv:p-10 tv:text-xl">{people.length ? TEXT.matchesEmpty : TEXT.matchesNoPeople}</p>
{:else}
  <ol class="grid grid-cols-1 rail:grid-cols-2 lg:grid-cols-3 tallscreen:grid-cols-2 ultrawide:grid-cols-4">
    {#each ranked as match, index (match.id)}
      <li class="reveal flex flex-col gap-2 border-b border-r border-line p-3 short:p-2.5 tv:gap-4 tv:p-6" style:--reveal-order={Math.min(index, 8)}>
        <div class="flex items-baseline justify-between gap-2">
          <h4 class="min-w-0 truncate font-display text-lg leading-tight text-ink tv:text-3xl">{match.name}</h4>
          <span class="shrink-0 border px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider tv:text-base
            {STRONG_BANDS.includes(match.band) ? 'border-neon-red text-neon-red' : 'border-line text-ink-muted'}">{BAND_LABELS[match.band]}</span>
        </div>
        <p class="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-demo tv:text-base">
          <FlaskConical class="size-3 tv:size-5" aria-hidden="true" />{TEXT.simulated}
        </p>
        {#if match.reasons.length}
          <ul class="flex flex-col gap-0.5 text-xs leading-relaxed text-ink tv:text-lg">
            {#each match.reasons as reason (reason.code + reason.field)}<li>{reasonText(reason)}</li>{/each}
          </ul>
        {/if}
        <details class="group text-xs tv:text-lg">
          <summary class="cursor-pointer text-ink-muted transition-colors duration-200 hover:text-ink">{TEXT.theirPublic.replace('{name}', match.name)}</summary>
          <div class="pt-2"><PublicFields view={match.view} empty={TEXT.nothingPublic} /></div>
        </details>
      </li>
    {/each}
  </ol>
{/if}
