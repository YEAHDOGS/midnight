<script>
  // The reader for the Terms, Privacy notice and Community rules, and the report form. A modal dialog that
  // opens from the legal bar and from the age gate, so everything can be read before accepting anything.
  import Flag from '@lucide/svelte/icons/flag';
  import X from '@lucide/svelte/icons/x';
  import Segmented from '../components/Segmented.svelte';
  import { DEMO_ONLY } from './demoOnly.js';
  import { MAX_REPORT_LENGTH, TERMS_VERSION, saveReport } from './gate.js';
  import TEXT from './legal.json';

  const REPORT = 'report';
  const TABS = Object.entries(TEXT.links).map(([value, label]) => ({ value, label }));
  const REASONS = Object.entries(TEXT.reportReasons);
  const BUILD = DEMO_ONLY ? 'demo' : 'live';
  const FIELD_CLASS = 'w-full min-w-0 border border-line bg-card px-3 py-2.5 text-sm text-ink placeholder:text-ink-faint transition-colors duration-200 hover:border-line-strong focus:border-neon-red tv:px-5 tv:py-4 tv:text-2xl';
  const LABEL_CLASS = 'text-[11px] font-bold uppercase tracking-wider text-ink-faint tv:text-xl';

  /** @type {{ tab: string | null, acceptedAt: number, onTab: (tab: string) => void, onClose: () => void, onWithdraw: () => void }} */
  let { tab, acceptedAt, onTab, onClose, onWithdraw } = $props();

  /** @type {HTMLDialogElement | undefined} */
  let dialog = $state();
  /** @type {HTMLElement | undefined} */
  let page = $state();
  let reason = $state(REASONS[0][0]);
  let details = $state('');
  /** @type {'idle' | 'saved' | 'failed'} */
  let reportState = $state('idle');

  // tab is null while the dialog is closed; the last document stays rendered behind it
  let shown = $state(TABS[0].value);
  const doc = $derived(/** @type {Record<string, { title: string, sections: { heading: string, body: (string | { only: string, text: string })[] }[] }>} */ (TEXT.docs)[shown]);

  $effect(() => {
    if (!dialog) return;
    if (!tab) return dialog.close();
    shown = tab;
    if (!dialog.open) dialog.showModal();
    page?.scrollTo(0, 0);
  });

  /** @param {SubmitEvent} event */
  function submitReport(event) {
    event.preventDefault();
    reportState = saveReport(reason, details) ? 'saved' : 'failed';
    if (reportState === 'saved') details = '';
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<!-- A click on the backdrop lands on the dialog itself; Escape already closes it from the keyboard -->
<dialog bind:this={dialog} aria-label={TEXT.dialogLabel} onclose={onClose} onclick={(event) => event.target === dialog && onClose()}
  class="legal m-auto h-[min(100%,46rem)] max-h-none w-[min(100%,44rem)] max-w-none border border-line bg-app p-0 text-ink backdrop:bg-scrim tv:h-[min(100%,70rem)] tv:w-[min(100%,72rem)]">
  <div class="grid h-full min-h-0 grid-rows-[auto_auto_minmax(0,1fr)]">
    <header class="flex items-center justify-between gap-3 border-b border-line py-2 pl-4 pr-2 short:py-1 tv:py-5 tv:pl-8 tv:pr-5">
      <h2 class="truncate font-display text-xl leading-none tracking-wide tv:text-5xl">{shown === REPORT ? TEXT.reportTitle : doc.title}</h2>
      <button type="button" onclick={onClose} aria-label={TEXT.close}
        class="flex size-9 shrink-0 items-center justify-center border border-line text-ink-muted transition-[transform,color,border-color] duration-200 ease-spring hover:border-line-strong hover:text-ink active:scale-90 tv:size-16">
        <X class="size-4 tv:size-8" aria-hidden="true" />
      </button>
    </header>

    <div class="border-b border-line p-2 tv:p-4">
      <Segmented label={TEXT.documents} value={shown} options={TABS} onchange={onTab} />
    </div>

    <!-- The one place the app lets text be selected and the page scroll: these are documents -->
    <div bind:this={page} class="min-h-0 touch-pan-y select-text overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 tv:px-10 tv:py-8">
      {#key shown}
        <div class="legal-page flex flex-col gap-4 tv:gap-8">
          {#if shown === REPORT}
            <p class="text-sm leading-relaxed text-ink-muted tv:text-2xl">{DEMO_ONLY ? TEXT.reportIntroDemo : TEXT.reportIntroLive}</p>
            <p class="border border-neon-red bg-neon-red-soft px-3 py-2 text-sm leading-relaxed text-ink tv:px-5 tv:py-4 tv:text-2xl">{TEXT.reportEmergency}</p>
            <form class="flex flex-col gap-3 tv:gap-6" onsubmit={submitReport}>
              <label class="flex flex-col gap-1.5">
                <span class={LABEL_CLASS}>{TEXT.reportReason}</span>
                <select class="{FIELD_CLASS} scheme-dark" bind:value={reason} onchange={() => (reportState = 'idle')}>
                  {#each REASONS as [value, label] (value)}
                    <option {value}>{label}</option>
                  {/each}
                </select>
              </label>
              <label class="flex flex-col gap-1.5">
                <span class={LABEL_CLASS}>{TEXT.reportDetails}</span>
                <textarea class="{FIELD_CLASS} h-28 resize-none short:h-16 tv:h-48" bind:value={details} maxlength={MAX_REPORT_LENGTH}
                  placeholder={TEXT.reportDetailsPlaceholder} oninput={() => (reportState = 'idle')}></textarea>
              </label>
              <button type="submit"
                class="flex items-center justify-center gap-2 border border-neon-red bg-neon-red px-3 py-3 text-sm font-bold text-accent-ink transition-[transform,background-color] duration-200 ease-spring hover:bg-neon-red-hover active:scale-95 tv:gap-4 tv:py-5 tv:text-2xl">
                <Flag class="size-4 shrink-0 tv:size-7" aria-hidden="true" />{TEXT.reportSubmit}
              </button>
              <!-- Keeps its line while empty, so the form never jumps -->
              <p role="status" class="min-h-5 text-sm transition-opacity duration-300 tv:min-h-8 tv:text-2xl {reportState === 'idle' ? 'opacity-0' : 'opacity-100'} {reportState === 'failed' ? 'text-neon-red' : 'text-online'}">
                {reportState === 'failed' ? TEXT.reportFailed : reportState === 'saved' ? TEXT.reportSaved : ''}
              </p>
            </form>
          {:else}
            <p class={LABEL_CLASS}>{TEXT.updated.replace('{version}', TERMS_VERSION)}</p>
            {#each doc.sections as section (section.heading)}
              <section class="flex flex-col gap-2 tv:gap-4">
                <h3 class="text-base font-bold text-ink tv:text-3xl">{section.heading}</h3>
                {#each section.body as paragraph, index (index)}
                  {#if typeof paragraph === 'string' || paragraph.only === BUILD}
                    <p class="text-sm leading-relaxed text-ink-muted tv:text-2xl">{typeof paragraph === 'string' ? paragraph : paragraph.text}</p>
                  {/if}
                {/each}
              </section>
            {/each}
            {#if acceptedAt}
              <div class="flex flex-col items-start gap-2 border-t border-line pt-4 tv:gap-4 tv:pt-8">
                <p class="text-sm leading-relaxed text-ink-muted tv:text-2xl">{TEXT.acceptedOn.replace('{date}', new Date(acceptedAt).toLocaleDateString())}</p>
                <button type="button" onclick={onWithdraw}
                  class="border border-line px-3 py-2 text-sm font-semibold text-ink-muted transition-[transform,color,border-color] duration-200 ease-spring hover:border-line-strong hover:text-ink active:scale-95 tv:px-5 tv:py-4 tv:text-2xl">
                  {TEXT.withdraw}
                </button>
                <p class="text-xs text-ink-faint tv:text-xl">{TEXT.withdrawHint}</p>
              </div>
            {/if}
          {/if}
        </div>
      {/key}
    </div>
  </div>
</dialog>

<style>
  @keyframes legal-in {
    from {
      transform: translateY(1rem) scale(0.98);
      opacity: 0;
    }
  }

  @keyframes legal-fade {
    from {
      opacity: 0;
    }
  }

  .legal[open] {
    animation: legal-in 0.28s cubic-bezier(0.2, 0.7, 0.2, 1);
  }

  .legal[open]::backdrop,
  .legal-page {
    animation: legal-fade 0.22s ease-out;
  }

  @media (prefers-reduced-motion: reduce) {
    .legal[open],
    .legal[open]::backdrop,
    .legal-page {
      animation: none;
    }
  }
</style>
