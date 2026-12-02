<script>
  // Renders a public projection (privacy.js projectPublic) and nothing else: the one safe way to show another
  // person's compatibility answers. Also used for the visitor's own "what others see" preview.
  import { FIELD_IDS } from './fields.js';
  import { fieldLabel, valueLabels } from './labels.js';

  /** @type {{ view: import('./privacy.js').PublicProfile, empty?: string }} */
  let { view, empty = '' } = $props();

  // Registry order, so the same answers always appear in the same place
  const shown = $derived(FIELD_IDS.filter((id) => Object.hasOwn(view.fields, id)));
</script>

{#if shown.length}
  <dl class="grid grid-cols-1 gap-x-4 gap-y-2 rail:grid-cols-2 tv:gap-y-4">
    {#each shown as id (id)}
      <div class="min-w-0">
        <dt class="text-[10px] font-bold uppercase tracking-wider text-ink-faint tv:text-base">{fieldLabel(id)}</dt>
        <dd class="mt-0.5 flex flex-wrap gap-1">
          {#each valueLabels(id, view.fields[id]) as label (label)}
            <span class="border border-line px-1.5 py-0.5 text-[11px] text-ink-muted tv:text-lg">{label}</span>
          {/each}
        </dd>
      </div>
    {/each}
  </dl>
{:else if empty}
  <p class="text-xs text-ink-faint tv:text-lg">{empty}</p>
{/if}
