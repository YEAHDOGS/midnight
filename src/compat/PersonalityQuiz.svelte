<script>
  // The 16-type quiz, a page of statements at a time, and the result it leads to.
  import ChevronLeft from '@lucide/svelte/icons/chevron-left';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
  import PERSONALITY from './personality.json';
  import { temperamentInfo, typeInfo } from './labels.js';
  import { AXES, QUESTIONS, temperamentOf } from './personality.js';
  import { TYPE_FIELD } from './fields.js';
  import TEXT from './text.json';

  const PAGE_SIZE = 4;
  const PAGES = Math.ceil(QUESTIONS.length / PAGE_SIZE);
  const SCALE = PERSONALITY.scale;
  const KEY_STEPS = /** @type {Record<string, number>} */ ({ ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 });
  const NAV_CLASS = 'flex items-center gap-1 border border-line px-2 py-1.5 text-xs font-semibold text-ink-muted transition-[transform,color,border-color] duration-200 ease-spring hover:border-line-strong hover:text-ink active:scale-95 disabled:opacity-35 tv:px-4 tv:py-3 tv:text-lg';
  // Dots grow toward the ends of the scale, so strength of feeling is visible without reading the labels
  const DOT_SIZES = ['size-5', 'size-4', 'size-3', 'size-4', 'size-5'];

  /** @type {{ compat: import('./compat.svelte.js').Compat }} */
  let { compat } = $props();

  let page = $state(0);

  const result = $derived(compat.quizResult);
  const shown = $derived(QUESTIONS.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE));
  const code = $derived(/** @type {string} */ (compat.profile.fields[TYPE_FIELD]?.value ?? ''));
  const type = $derived(typeInfo(code));
  const temperament = $derived(temperamentInfo(temperamentOf(code)));
  // The quiz's own reading of each axis only describes the type when the type came from the quiz
  const axes = $derived(result.complete && result.code === code ? result.axes : []);

  /**
   * Arrow keys move the answer, as radios do.
   * @param {KeyboardEvent & { currentTarget: HTMLButtonElement }} event
   * @param {string} questionId
   * @param {number} answer the focused button's answer, 1 to 5
   */
  function keydown(event, questionId, answer) {
    const step = KEY_STEPS[event.key];
    if (!step) return;
    event.preventDefault();
    const next = Math.min(SCALE.length, Math.max(1, answer + step));
    compat.answerQuiz(questionId, next);
    /** @type {HTMLElement | null | undefined} */ (event.currentTarget.parentElement?.children[next - 1])?.focus();
  }
</script>

<div class="flex flex-col border-b border-line">
  <div class="flex flex-col gap-1 border-b border-line p-3 short:p-2.5 tv:gap-3 tv:p-6">
    <h3 class="text-xs font-bold uppercase tracking-widest text-ink tv:text-lg">{TEXT.quizTitle}</h3>
    <p class="text-[11px] leading-relaxed text-ink-faint tv:text-base">{TEXT.quizHint}</p>
  </div>

  {#if type}
    <div class="grid grid-cols-1 gap-3 border-b border-line bg-app p-3 rail:grid-cols-2 short:p-2.5 tv:gap-8 tv:p-6" aria-live="polite">
      <div class="min-w-0">
        <p class="text-[10px] font-bold uppercase tracking-widest text-ink-faint tv:text-base">{TEXT.quizResult}</p>
        <p class="flex flex-wrap items-baseline gap-x-2 font-display text-fluid-title leading-tight text-ink">
          <span class="text-neon-red">{code}</span><span>{type.name}</span>
        </p>
        <p class="mt-1 text-xs leading-relaxed text-ink-muted tv:text-lg">{type.blurb}</p>
        {#if temperament}
          <p class="mt-2 text-xs font-semibold text-ink tv:text-lg">{TEXT.temperament.replace('{name}', temperament.name)}</p>
          <p class="text-xs leading-relaxed text-ink-muted tv:text-lg">{temperament.blurb}</p>
        {/if}
      </div>
      {#if axes.length}
        <ul class="flex flex-col justify-center gap-1.5 tv:gap-3">
          {#each axes as axis, index (axis.id)}
            {@const first = axis.letter === AXES[index].poles[0]}
            <li class="grid grid-cols-[5.5rem_1fr_5.5rem] items-center gap-2 text-[11px] text-ink-faint tv:grid-cols-[10rem_1fr_10rem] tv:text-base">
              <span class="truncate text-right {first ? 'font-bold text-ink' : ''}">{AXES[index].labels[0]}</span>
              <span class="relative h-1.5 bg-line" title={axis.clarity ? undefined : TEXT.quizClose}>
                <span class="absolute inset-y-0 w-1/2 bg-neon-red transition-transform duration-500 ease-spring {first ? 'right-1/2 origin-right' : 'left-1/2 origin-left'}"
                  style:transform="scaleX({axis.clarity})"></span>
              </span>
              <span class="truncate {first ? '' : 'font-bold text-ink'}">{AXES[index].labels[1]}</span>
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  {/if}

  <!-- Progress: a bar that fills as statements are answered -->
  <div class="flex items-center gap-3 border-b border-line px-3 py-2 text-[11px] text-ink-faint short:px-2.5 tv:px-6 tv:py-4 tv:text-base">
    <span class="h-1 min-w-0 flex-1 bg-line" role="progressbar" aria-valuemin="0" aria-valuemax={result.total} aria-valuenow={result.answered} aria-label={TEXT.quizTitle}>
      <span class="block h-full origin-left bg-neon-red transition-transform duration-500 ease-spring" style:transform="scaleX({result.answered / result.total})"></span>
    </span>
    <span class="shrink-0 tabular-nums">{TEXT.quizProgress.replace('{answered}', String(result.answered)).replace('{total}', String(result.total))}</span>
  </div>

  <ol class="grid grid-cols-1 rail:grid-cols-2 tallscreen:grid-cols-1" start={page * PAGE_SIZE + 1}>
    {#each shown as question (question.id)}
      {@const answer = compat.quiz[question.id]}
      <li class="flex flex-col gap-2 border-b border-r border-line p-3 short:gap-1.5 short:p-2.5 tv:gap-4 tv:p-6">
        <p id="compat-{question.id}" class="min-h-8 text-xs leading-relaxed text-ink tv:min-h-14 tv:text-xl">{question.text}</p>
        <div class="flex items-center gap-2 text-[10px] text-ink-faint tv:text-base">
          <span class="w-14 shrink-0 text-right leading-tight tv:w-28">{SCALE[0]}</span>
          <div role="radiogroup" aria-labelledby="compat-{question.id}" class="flex flex-1 items-center justify-between">
            {#each SCALE as label, index (label)}
              {@const checked = answer === index + 1}
              <button type="button" role="radio" aria-checked={checked} aria-label={label} title={label}
                tabindex={checked || (!answer && index === 0) ? 0 : -1}
                onclick={() => compat.answerQuiz(question.id, index + 1)} onkeydown={(event) => keydown(event, question.id, index + 1)}
                class="flex size-8 items-center justify-center transition-transform duration-200 ease-spring hover:scale-110 active:scale-90 tv:size-14">
                <span class="{DOT_SIZES[index]} rounded-full border transition-[background-color,border-color,transform] duration-300 ease-spring tv:scale-150
                  {checked ? 'scale-110 border-neon-red bg-neon-red' : 'border-line-strong'}"></span>
              </button>
            {/each}
          </div>
          <span class="w-14 shrink-0 leading-tight tv:w-28">{SCALE[SCALE.length - 1]}</span>
        </div>
      </li>
    {/each}
  </ol>

  <div class="flex items-center justify-between gap-2 p-3 short:p-2.5 tv:p-6">
    <button type="button" class={NAV_CLASS} disabled={page === 0} onclick={() => page -= 1}>
      <ChevronLeft class="size-3.5 tv:size-5" aria-hidden="true" />{TEXT.quizPrevious}
    </button>
    <span class="flex items-center gap-2 text-[11px] tabular-nums text-ink-faint tv:text-base">
      {TEXT.quizPage.replace('{page}', String(page + 1)).replace('{pages}', String(PAGES))}
      {#if result.answered}
        <button type="button" class={NAV_CLASS} aria-label={TEXT.quizRestart} title={TEXT.quizRestart} onclick={() => { compat.resetQuiz(); page = 0; }}>
          <RotateCcw class="size-3.5 tv:size-5" aria-hidden="true" />
        </button>
      {/if}
    </span>
    <button type="button" class={NAV_CLASS} disabled={page === PAGES - 1} onclick={() => page += 1}>
      {TEXT.quizNext}<ChevronRight class="size-3.5 tv:size-5" aria-hidden="true" />
    </button>
  </div>
</div>
