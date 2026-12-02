<script>
  // Bulk switches for one section: use everything or nothing in matching, show or hide everything, or erase it.
  import TEXT from './text.json';
  import { fieldsIn } from './fields.js';

  const BUTTON_CLASS = 'border border-line px-2 py-1.5 text-[11px] font-semibold text-ink-muted transition-[transform,color,border-color] duration-200 ease-spring hover:border-line-strong hover:text-ink active:scale-95 disabled:opacity-35 tv:px-4 tv:py-3 tv:text-base';

  /** @type {{ compat: import('./compat.svelte.js').Compat, section: string, children?: import('svelte').Snippet<[string]> }} */
  let { compat, section, children } = $props();

  const answered = $derived(fieldsIn(section).map((def) => compat.profile.fields[def.id]).filter(Boolean));
  const allMatch = $derived(answered.length > 0 && answered.every((field) => field.match));
  const anyPublic = $derived(answered.some((field) => field.public));
</script>

<div class="flex flex-wrap items-center gap-1 border-b border-line p-3 short:p-2.5 tv:gap-3 tv:p-6">
  <button type="button" class={BUTTON_CLASS} disabled={!answered.length} onclick={() => compat.setSectionPrivacy(section, { match: !allMatch })}>
    {allMatch ? TEXT.sectionMatchNone : TEXT.sectionMatchAll}
  </button>
  <button type="button" class={BUTTON_CLASS} disabled={!answered.length} onclick={() => compat.setSectionPrivacy(section, { public: !anyPublic })}>
    {anyPublic ? TEXT.sectionHideAll : TEXT.sectionShowAll}
  </button>
  <button type="button" class={BUTTON_CLASS} disabled={!answered.length} onclick={() => compat.clearSection(section)}>{TEXT.sectionErase}</button>
  <!-- Section-specific extras, handed the shared button style -->
  {@render children?.(BUTTON_CLASS)}
</div>
