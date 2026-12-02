<script>
  // The whole compatibility feature in one panel: favorites, the personality quiz, the optional intimacy
  // questionnaire, demo matches and a preview of what other people see. Fills whatever box the shell gives it
  // and scrolls inside itself. See index.js for how to mount it.
  import Eye from '@lucide/svelte/icons/eye';
  import Heart from '@lucide/svelte/icons/heart';
  import HeartHandshake from '@lucide/svelte/icons/heart-handshake';
  import Lock from '@lucide/svelte/icons/lock';
  import ShieldCheck from '@lucide/svelte/icons/shield-check';
  import Sparkles from '@lucide/svelte/icons/sparkles';
  import X from '@lucide/svelte/icons/x';
  import ChoiceField from './ChoiceField.svelte';
  import FavoriteField from './FavoriteField.svelte';
  import { FAVORITE_FIELDS, MAX_FAVORITES, SECTION_FAVORITES, SECTION_PERSONALITY, SHARED_TASTE_FIELD, TYPE_FIELD, WANT_TEMPERAMENTS_FIELD } from './fields.js';
  import IntimacyForm from './IntimacyForm.svelte';
  import MatchList from './MatchList.svelte';
  import PersonalityQuiz from './PersonalityQuiz.svelte';
  import PublicFields from './PublicFields.svelte';
  import SectionTools from './SectionTools.svelte';
  import TEXT from './text.json';

  const TABS = /** @type {{ id: keyof typeof TEXT.tabs, icon: import('svelte').Component<any> }[]} */ ([
    { id: 'favorites', icon: Heart },
    { id: 'personality', icon: Sparkles },
    { id: 'intimacy', icon: ShieldCheck },
    { id: 'matches', icon: HeartHandshake },
    { id: 'preview', icon: Eye },
  ]);
  const KEY_STEPS = /** @type {Record<string, number>} */ ({ ArrowLeft: -1, ArrowRight: 1 });
  const GRID_CLASS = 'grid grid-cols-1 rail:grid-cols-2 lg:grid-cols-3 tallscreen:grid-cols-2 ultrawide:grid-cols-4';
  const HINT_CLASS = 'border-b border-line p-3 text-[11px] leading-relaxed text-ink-faint short:p-2.5 tv:p-6 tv:text-base';

  /** @type {{ compat: import('./compat.svelte.js').Compat, people?: { id: string, name: string }[], onclose?: () => void }} */
  let { compat, people = [], onclose } = $props();

  let tab = $state(TABS[0].id);

  const index = $derived(TABS.findIndex((other) => other.id === tab));
  const answers = $derived(Object.values(compat.profile.fields));
  const counts = $derived(TEXT.previewCount
    .replace('{public}', String(Object.keys(compat.publicView.fields).length))
    .replace('{match}', String(answers.filter((field) => field.match).length))
    .replace('{total}', String(answers.length)));

  /** @param {KeyboardEvent & { currentTarget: HTMLButtonElement }} event left and right move between tabs */
  function keydown(event) {
    const step = KEY_STEPS[event.key];
    if (!step) return;
    event.preventDefault();
    const next = TABS[(index + step + TABS.length) % TABS.length].id;
    tab = next;
    /** @type {HTMLElement | null | undefined} */ (event.currentTarget.parentElement?.querySelector(`[data-tab="${next}"]`))?.focus();
  }
</script>

<section aria-labelledby="compat-title" class="flex h-full min-h-0 w-full flex-col bg-card text-ink">
  <header class="flex shrink-0 items-center justify-between gap-2 border-b border-line px-3 py-2 short:py-1.5 tv:px-6 tv:py-4">
    <h2 id="compat-title" class="min-w-0 truncate font-display text-lg leading-tight tv:text-3xl">{TEXT.title}</h2>
    <div class="flex shrink-0 items-center gap-2">
      <span class="flex items-center gap-1 border border-online bg-online-soft px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-online tv:text-base">
        <Lock class="size-3 tv:size-5" aria-hidden="true" />{TEXT.localOnly}
      </span>
      {#if onclose}
        <button type="button" aria-label={TEXT.close} onclick={onclose}
          class="flex size-8 items-center justify-center border border-line text-ink-muted transition-[transform,color,border-color] duration-200 ease-spring hover:border-line-strong hover:text-ink active:scale-90 tv:size-14">
          <X class="size-4 tv:size-6" aria-hidden="true" />
        </button>
      {/if}
    </div>
  </header>

  <!-- Tabs: a thumb slides under the chosen one. Labels give way to icons alone on narrow screens. -->
  <div role="tablist" aria-label={TEXT.title} class="relative grid shrink-0 grid-cols-5 border-b border-line">
    <span aria-hidden="true" class="absolute bottom-0 left-0 h-0.5 w-1/5 bg-neon-red transition-transform duration-300 ease-spring" style:transform="translateX({index * 100}%)"></span>
    {#each TABS as item (item.id)}
      {@const selected = item.id === tab}
      <button type="button" role="tab" id="compat-tab-{item.id}" data-tab={item.id} aria-selected={selected} aria-controls="compat-tabpanel"
        aria-label={TEXT.tabs[item.id]} tabindex={selected ? 0 : -1} onclick={() => tab = item.id} onkeydown={keydown}
        class="flex min-w-0 items-center justify-center gap-1.5 px-1 py-2.5 text-xs font-semibold transition-[color,transform] duration-200 ease-spring active:scale-95 short:py-2 tv:gap-3 tv:py-5 tv:text-xl
          {selected ? 'text-ink' : 'text-ink-faint hover:text-ink-muted'}">
        <item.icon class="size-4 shrink-0 tv:size-6" aria-hidden="true" /><span class="hidden truncate sm:inline">{TEXT.tabs[item.id]}</span>
      </button>
    {/each}
  </div>

  <div id="compat-tabpanel" role="tabpanel" aria-labelledby="compat-tab-{tab}" tabindex="-1" class="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain touch-pan-y">
    {#key tab}
      <div class="reveal">
        {#if tab === 'favorites'}
          <p class={HINT_CLASS}>{TEXT.privacyIntro} {TEXT.favoritesHint.replace('{max}', String(MAX_FAVORITES))}</p>
          <SectionTools {compat} section={SECTION_FAVORITES} />
          <div class={GRID_CLASS}>
            {#each FAVORITE_FIELDS as id (id)}<FavoriteField {compat} {id} />{/each}
            <ChoiceField {compat} id={SHARED_TASTE_FIELD} />
          </div>
        {:else if tab === 'personality'}
          <PersonalityQuiz {compat} />
          <SectionTools {compat} section={SECTION_PERSONALITY} />
          <div class="grid grid-cols-1 rail:grid-cols-2">
            <ChoiceField {compat} id={TYPE_FIELD} hint={TEXT.quizKnown} />
            <ChoiceField {compat} id={WANT_TEMPERAMENTS_FIELD} />
          </div>
        {:else if tab === 'intimacy'}
          <IntimacyForm {compat} />
        {:else if tab === 'matches'}
          <MatchList {compat} {people} />
        {:else}
          <div class="flex flex-col gap-3 p-3 short:gap-2 short:p-2.5 tv:gap-6 tv:p-6">
            <div>
              <h3 class="text-xs font-bold uppercase tracking-widest text-ink tv:text-lg">{TEXT.previewTitle}</h3>
              <p class="mt-1 text-[11px] leading-relaxed text-ink-faint tv:text-base">{TEXT.previewHint}</p>
            </div>
            <div class="border border-line bg-app p-3 tv:p-6"><PublicFields view={compat.publicView} empty={TEXT.previewEmpty} /></div>
            <p class="text-[11px] tabular-nums text-ink-muted tv:text-base">{counts}</p>
            <div class="flex flex-wrap items-center gap-2 border-t border-line pt-3">
              <button type="button" disabled={!answers.length && !compat.quizResult.answered} onclick={() => compat.reset()}
                class="border border-neon-red px-3 py-2 text-xs font-semibold text-neon-red transition-[transform,background-color] duration-200 ease-spring hover:bg-neon-red-soft active:scale-95 disabled:opacity-35 tv:px-6 tv:py-4 tv:text-lg">
                {TEXT.eraseAll}
              </button>
              <p class="min-w-0 flex-1 text-[11px] leading-relaxed text-ink-faint tv:text-base">{TEXT.eraseAllHint}</p>
            </div>
          </div>
        {/if}
      </div>
    {/key}
  </div>
</section>
