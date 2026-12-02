<script>
  // A one-of-many choice as a radio group, with a thumb that slides to the checked option.
  const KEY_STEPS = /** @type {Record<string, number>} */ ({ ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 });

  /** @type {{ label: string, value: string, options: { value: string, label: string, disabled?: boolean }[], disabled?: boolean, onchange: (value: string) => void }} */
  let { label, value, options, disabled = false, onchange } = $props();

  const index = $derived(Math.max(0, options.findIndex((option) => option.value === value)));

  /** @param {KeyboardEvent & { currentTarget: HTMLButtonElement }} event arrow keys move the choice, as radios do */
  function keydown(event) {
    const step = KEY_STEPS[event.key];
    if (!step) return;
    event.preventDefault();
    const enabled = options.filter((option) => !option.disabled);
    const next = enabled[(enabled.findIndex((option) => option.value === value) + step + enabled.length) % enabled.length];
    onchange(next.value);
    /** @type {HTMLElement | null | undefined} */ (event.currentTarget.parentElement?.querySelector(`[data-value="${next.value}"]`))?.focus();
  }
</script>

<div role="radiogroup" aria-label={label} class="relative grid overflow-hidden border border-line bg-app"
  style:grid-template-columns="repeat({options.length}, minmax(0, 1fr))">
  <span aria-hidden="true" class="absolute inset-y-0 left-0 bg-neon-red transition-[transform,opacity] duration-300 ease-spring {disabled ? 'opacity-30' : ''}"
    style:width="{100 / options.length}%" style:transform="translateX({index * 100}%)"></span>
  {#each options as option (option.value)}
    {@const checked = option.value === value}
    <button type="button" role="radio" aria-checked={checked} tabindex={checked ? 0 : -1} data-value={option.value}
      disabled={disabled || option.disabled} onclick={() => onchange(option.value)} onkeydown={keydown}
      class="relative z-10 truncate px-0.5 py-2 text-xs font-semibold transition-colors duration-200 active:scale-95 disabled:opacity-40 tv:py-3 tv:text-lg
        {checked ? 'text-accent-ink' : 'text-ink-muted hover:text-ink'}">
      {option.label}
    </button>
  {/each}
</div>
