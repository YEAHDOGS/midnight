<script>
  // The two independent switches every answer carries: may the matcher read it, and may other people see it.
  import Eye from '@lucide/svelte/icons/eye';
  import EyeOff from '@lucide/svelte/icons/eye-off';
  import HeartHandshake from '@lucide/svelte/icons/heart-handshake';
  import TEXT from './text.json';

  const SWITCH_CLASS = 'flex items-center gap-1 border px-1.5 py-1 text-[10px] font-bold uppercase tracking-wider transition-[transform,color,background-color,border-color] duration-200 ease-spring active:scale-90 disabled:opacity-35 tv:px-3 tv:py-2 tv:text-base';
  const OFF_CLASS = 'border-line text-ink-faint hover:border-line-strong hover:text-ink-muted';
  const ICON_CLASS = 'size-3 shrink-0 tv:size-5';

  /** @type {{ label: string, field: import('./fields.js').Field | undefined, onchange: (change: { match?: boolean, public?: boolean }) => void }} */
  let { label, field, onchange } = $props();

  const matchOn = $derived(field?.match === true);
  const publicOn = $derived(field?.public === true);
</script>

<div class="flex shrink-0 items-center gap-1" title={field ? undefined : TEXT.answerFirst}>
  <button type="button" disabled={!field} aria-pressed={matchOn} onclick={() => onchange({ match: !matchOn })}
    aria-label={(matchOn ? TEXT.matchOn : TEXT.matchOff).replace('{field}', label)}
    class="{SWITCH_CLASS} {matchOn ? 'border-online bg-online-soft text-online' : OFF_CLASS}">
    <HeartHandshake class={ICON_CLASS} aria-hidden="true" />{TEXT.matchSwitch}
  </button>
  <button type="button" disabled={!field} aria-pressed={publicOn} onclick={() => onchange({ public: !publicOn })}
    aria-label={(publicOn ? TEXT.publicOn : TEXT.publicOff).replace('{field}', label)}
    class="{SWITCH_CLASS} {publicOn ? 'border-demo bg-demo-soft text-demo' : OFF_CLASS}">
    {#if publicOn}<Eye class={ICON_CLASS} aria-hidden="true" />{:else}<EyeOff class={ICON_CLASS} aria-hidden="true" />{/if}{TEXT.publicSwitch}
  </button>
</div>
