<script>
  // One favorites list (movies, music or books): typed entries as removable chips, with its privacy switches.
  import Plus from '@lucide/svelte/icons/plus';
  import X from '@lucide/svelte/icons/x';
  import SUGGESTIONS from './demo-pools.json';
  import { MAX_FAVORITES, MAX_FAVORITE_LENGTH } from './fields.js';
  import { fieldLabel } from './labels.js';
  import PrivacySwitches from './PrivacySwitches.svelte';
  import TEXT from './text.json';

  /** @type {{ compat: import('./compat.svelte.js').Compat, id: string }} */
  let { compat, id } = $props();

  let draft = $state('');

  const label = $derived(fieldLabel(id));
  const field = $derived(compat.profile.fields[id]);
  const items = $derived(/** @type {string[]} */ (field?.value ?? []));
  const full = $derived(items.length >= MAX_FAVORITES);
  const suggestions = $derived((/** @type {Record<string, string[]>} */ (SUGGESTIONS)[id] ?? []).filter((title) => !items.includes(title)));

  /** @param {SubmitEvent} event */
  function add(event) {
    event.preventDefault();
    if (!draft.trim() || full) return;
    compat.setValue(id, [...items, draft]);
    draft = '';
  }
</script>

<div class="flex flex-col gap-2 border-b border-r border-line p-3 short:gap-1.5 short:p-2.5 tv:gap-4 tv:p-6">
  <div class="flex items-start justify-between gap-2">
    <h4 class="min-w-0 text-xs font-bold text-ink tv:text-xl">{label}</h4>
    <PrivacySwitches {label} {field} onchange={(change) => compat.setPrivacy(id, change)} />
  </div>
  <ul class="flex min-h-7 flex-wrap gap-1 tv:min-h-12" aria-label={label}>
    {#each items as item (item)}
      <li class="flex min-w-0 items-center gap-1 border border-line-strong py-0.5 pl-2 text-xs text-ink tv:text-lg">
        <span class="truncate">{item}</span>
        <button type="button" aria-label={TEXT.favoriteRemove.replace('{item}', item)} onclick={() => compat.setValue(id, items.filter((other) => other !== item))}
          class="flex size-6 shrink-0 items-center justify-center text-ink-faint transition-[transform,color] duration-200 ease-spring hover:text-neon-red active:scale-90 tv:size-9">
          <X class="size-3 tv:size-5" aria-hidden="true" />
        </button>
      </li>
    {/each}
  </ul>
  <form class="flex gap-1" onsubmit={add}>
    <input type="text" bind:value={draft} maxlength={MAX_FAVORITE_LENGTH} disabled={full} list="compat-suggest-{id}" autocomplete="off"
      aria-label={TEXT.favoriteAdd.replace('{field}', label)} placeholder={full ? '' : TEXT.favoritePlaceholder}
      class="min-w-0 flex-1 border border-line bg-app px-2 py-1.5 text-xs text-ink placeholder:text-ink-faint transition-colors duration-200 focus:border-line-strong disabled:opacity-40 tv:px-4 tv:py-3 tv:text-lg" />
    <datalist id="compat-suggest-{id}">
      {#each suggestions as title (title)}<option value={title}></option>{/each}
    </datalist>
    <button type="submit" disabled={full || !draft.trim()} aria-label={TEXT.favoriteAdd.replace('{field}', label)}
      class="flex size-8 shrink-0 items-center justify-center border border-line text-ink-muted transition-[transform,color,border-color] duration-200 ease-spring hover:border-line-strong hover:text-ink active:scale-90 disabled:opacity-35 tv:size-14">
      <Plus class="size-4 tv:size-6" aria-hidden="true" />
    </button>
  </form>
  {#if full}<p class="text-[11px] text-ink-faint tv:text-base">{TEXT.favoriteFull.replace('{max}', String(MAX_FAVORITES))}</p>{/if}
</div>
