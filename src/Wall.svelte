<script>
  // The Wall: one public, global feed everyone reads and writes at once. Live mode talks to api/wall;
  // demo mode simulates the feed and keeps everything on this device. Fills its parent's box.
  // State and rules live in src/wall/wallState.svelte.js.
  import { untrack } from 'svelte';
  import { flip } from 'svelte/animate';
  import { fly } from 'svelte/transition';
  import ArrowUp from '@lucide/svelte/icons/arrow-up';
  import CloudOff from '@lucide/svelte/icons/cloud-off';
  import Dices from '@lucide/svelte/icons/dices';
  import Flag from '@lucide/svelte/icons/flag';
  import FlaskConical from '@lucide/svelte/icons/flask-conical';
  import MessageCircleQuestionMark from '@lucide/svelte/icons/message-circle-question-mark';
  import Moon from '@lucide/svelte/icons/moon';
  import Repeat from '@lucide/svelte/icons/repeat';
  import Send from '@lucide/svelte/icons/send';
  import Sparkles from '@lucide/svelte/icons/sparkles';
  import Users from '@lucide/svelte/icons/users';
  import VenetianMask from '@lucide/svelte/icons/venetian-mask';
  import { WALL_MOODS, WALL_NAME_MAX } from './wall/rules.js';
  import { WALL_STATUS } from './wall/liveFeed.js';
  import TEXT from './wall/wall.strings.json';
  import { WallState, wallAge } from './wall/wallState.svelte.js';

  /** @type {{ demo?: boolean, apiBase?: string }} demo: simulate the wall offline. apiBase: API origin override. */
  let { demo = false, apiBase = '' } = $props();

  const MOOD_ICONS = { awake: Moon, ask: MessageCircleQuestionMark, confess: VenetianMask, song: Repeat, wish: Sparkles };
  /** The list counts as "at the top" within this many pixels; new posts then slide straight in. */
  const TOP_THRESHOLD_PX = 24;
  /** Characters left at which the counter turns into a warning. */
  const COUNTER_WARN_AT = 20;
  const ENTER_OFFSET_PX = -14;
  const MOTION_MS = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 280;
  const UNREACHABLE_STATUSES = [WALL_STATUS.RECONNECTING, WALL_STATUS.OFFLINE];
  const STATUS_TONE = {
    [WALL_STATUS.LIVE]: 'bg-online-soft text-online',
    [WALL_STATUS.POLLING]: 'bg-online-soft text-online',
    [WALL_STATUS.DEMO]: 'bg-demo-soft text-demo',
  };
  const STATUS_TONE_WAITING = 'bg-card text-ink-muted';

  const FIELD_CLASS =
    'w-full min-w-0 border border-line bg-card text-ink placeholder:text-ink-faint transition-colors duration-200 hover:border-line-strong focus:border-line-strong';
  const ICON_BUTTON_CLASS =
    'flex size-8 shrink-0 items-center justify-center text-ink-muted transition-transform duration-200 ease-spring hover:text-ink active:scale-90 tv:size-14';
  const CHIP_CLASS =
    'flex h-8 cursor-pointer items-center gap-1.5 border border-line bg-card px-2.5 text-xs text-ink-muted transition duration-200 ease-spring hover:border-line-strong hover:text-ink active:scale-95 peer-checked:border-neon-red peer-checked:bg-neon-red-soft peer-checked:text-ink peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ink tv:h-14 tv:gap-3 tv:px-5 tv:text-xl';
  const META_CLASS = 'text-[11px] leading-none text-ink-faint tv:text-lg';

  const uid = $props.id();
  // A new wall whenever the mode changes, so live and demo never share state
  const wall = $derived(new WallState({ demo, apiBase }));
  /** @type {HTMLDivElement | undefined} */
  let scroller = $state();

  const counterTone = $derived(wall.textLeft < 0 ? 'text-neon-red' : wall.textLeft <= COUNTER_WARN_AT ? 'text-demo' : 'text-ink-faint');
  const postLabel = $derived(wall.sending ? TEXT.sending : wall.cooldownLeft > 0 ? TEXT.wait.replace('{seconds}', String(wall.cooldownLeft)) : TEXT.post);
  const queuedLabel = $derived(wall.queued.length === 1 ? TEXT.newPosts.one : TEXT.newPosts.many.replace('{count}', String(wall.queued.length)));
  const isUnreachable = $derived(!wall.loaded && UNREACHABLE_STATUSES.includes(wall.status));

  $effect(() => {
    const current = wall;
    // The demo feed delivers its first posts inside start(). Untracked, so the lists it reads and writes there
    // do not become this effect's own dependencies and restart it forever.
    untrack(() => current.start());
    return () => current.stop();
  });

  function toTop() {
    wall.atTop = true;
    wall.showQueued();
    scroller?.scrollTo({ top: 0, behavior: MOTION_MS ? 'smooth' : 'auto' });
  }

  function onScroll() {
    wall.atTop = (scroller?.scrollTop ?? 0) <= TOP_THRESHOLD_PX;
    if (wall.atTop) wall.showQueued();
  }

  async function post() {
    if (!wall.canPost) return;
    toTop();
    await wall.submit();
  }

  /** @param {SubmitEvent} event */
  function onSubmit(event) {
    event.preventDefault();
    post();
  }

  /** Ctrl/Cmd + Enter posts; plain Enter stays a line break. @param {KeyboardEvent} event */
  function onTextKey(event) {
    if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    post();
  }
</script>

<section
  class="flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden bg-app text-ink rail:flex-row tallscreen:flex-col"
  aria-labelledby="{uid}-title"
>
  <!-- FEED: header, then the only scrolling region -->
  <div class="order-1 flex min-h-0 min-w-0 flex-1 flex-col rail:order-2 tallscreen:order-1">
    <header class="flex shrink-0 items-center justify-between gap-3 border-b border-line px-3 py-2 short:py-1.5 sm:px-4 tv:px-8 tv:py-5">
      <h2 id="{uid}-title" class="truncate font-display text-fluid-title leading-none text-ink">{TEXT.title}</h2>
      <div class="flex shrink-0 items-center gap-2 text-[11px] font-semibold uppercase tracking-wider tv:gap-4 tv:text-lg">
        {#if wall.readers > 0}
          <span class="flex items-center gap-1 text-ink-muted" aria-label={TEXT.readersLabel.replace('{count}', String(wall.readers))}>
            <Users class="size-3.5 tv:size-6" aria-hidden="true" />
            <span aria-hidden="true" class="tabular-nums">{TEXT.readers.replace('{count}', String(wall.readers))}</span>
          </span>
        {/if}
        <span role="status" class="flex items-center gap-1.5 px-2 py-1 transition-colors duration-300 tv:px-4 tv:py-2 {STATUS_TONE[wall.status] ?? STATUS_TONE_WAITING}">
          {#if wall.status === WALL_STATUS.DEMO}
            <FlaskConical class="size-3.5 tv:size-6" aria-hidden="true" />
          {:else}
            <span class="size-1.5 rounded-full bg-current tv:size-3 {wall.status === WALL_STATUS.LIVE ? '' : 'animate-pulse'}" aria-hidden="true"></span>
          {/if}
          {TEXT.status[wall.status]}
        </span>
      </div>
    </header>

    {#if demo}
      <p class="shrink-0 border-b border-line bg-demo-soft px-3 py-1.5 text-[11px] leading-snug text-demo short:hidden sm:px-4 tv:px-8 tv:py-4 tv:text-xl">{TEXT.demoNote}</p>
    {/if}

    <div class="relative min-h-0 flex-1">
      <!-- The scrolling list must take keyboard focus so arrow keys and TV remotes can scroll it -->
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <div
        bind:this={scroller}
        onscroll={onScroll}
        class="h-full touch-pan-y overflow-y-auto overflow-x-hidden overscroll-contain"
        role="region"
        aria-label={TEXT.feedLabel}
        tabindex="0"
      >
        {#if wall.posts.length === 0}
          <div class="flex h-full flex-col items-center justify-center gap-2 p-6 text-center short:gap-1 short:p-3" role={isUnreachable ? 'alert' : 'status'}>
            {#if isUnreachable}
              <CloudOff class="size-8 text-neon-red short:size-5 tv:size-14" aria-hidden="true" />
              <p class="font-display text-fluid-title leading-tight">{TEXT.unreachableTitle}</p>
              <p class="max-w-xs text-sm leading-relaxed text-ink-muted short:text-xs tv:max-w-xl tv:text-xl">{TEXT.unreachableBody}</p>
            {:else}
              <Moon class="size-8 text-neon-red short:size-5 tv:size-14 {wall.loaded ? '' : 'animate-pulse'}" aria-hidden="true" />
              <p class="font-display text-fluid-title leading-tight">{wall.loaded ? TEXT.emptyTitle : TEXT.loadingTitle}</p>
              {#if wall.loaded}<p class="text-sm text-ink-muted short:text-xs tv:text-xl">{TEXT.emptyBody}</p>{/if}
            {/if}
          </div>
        {:else}
          <ol class="grid grid-cols-1 content-start sm:grid-cols-2 sm:max-md:short:grid-cols-1 xl:grid-cols-3 tallscreen:grid-cols-2 ultrawide:grid-cols-4">
            {#each wall.posts as post (post.id)}
              {@const MoodIcon = MOOD_ICONS[post.mood] ?? Moon}
              <li
                class="group flex min-w-0 flex-col gap-2 border-b border-r border-line p-3 transition-colors duration-300 hover:bg-card sm:p-4 tv:gap-4 tv:p-8 {post.mine ? 'bg-card' : ''} {post.pending ? 'opacity-70' : ''}"
                in:fly={{ y: ENTER_OFFSET_PX, duration: MOTION_MS }}
                animate:flip={{ duration: MOTION_MS }}
              >
                <div class="flex min-w-0 items-center gap-2 text-xs tv:gap-4 tv:text-xl">
                  <MoodIcon class="size-4 shrink-0 text-neon-red tv:size-7" aria-hidden="true" />
                  <span class="truncate font-semibold text-ink">{post.name}</span>
                  {#if post.mine}
                    <span class="shrink-0 border border-neon-red px-1 text-[10px] font-semibold uppercase leading-4 tracking-wider text-neon-red tv:px-2 tv:text-base tv:leading-7">{TEXT.you}</span>
                  {/if}
                  <span class="shrink-0 text-ink-muted">{TEXT.moods[post.mood] ?? ''}</span>
                  <time class="ml-auto shrink-0 tabular-nums text-ink-muted" datetime={new Date(post.at).toISOString()}>
                    {post.pending ? TEXT.pending : wallAge(post.at, wall.now, TEXT.time)}
                  </time>
                  {#if !post.mine}
                    <button type="button" class="{ICON_BUTTON_CLASS} -my-2 -mr-2 hover:text-neon-red" aria-label={TEXT.report.replace('{name}', post.name)} title={TEXT.report.replace('{name}', post.name)} onclick={() => wall.report(post.id)}>
                      <Flag class="size-3.5 tv:size-6" aria-hidden="true" />
                    </button>
                  {/if}
                </div>
                <p class="select-text whitespace-pre-wrap text-sm leading-relaxed text-ink [overflow-wrap:anywhere] tv:text-2xl">{post.text}</p>
              </li>
            {/each}
          </ol>
          {#if wall.hasMore}
            <div class="flex justify-center p-3 tv:p-8">
              <button type="button" class="border border-line bg-card px-4 py-2 text-xs font-semibold text-ink transition duration-200 ease-spring hover:border-line-strong active:scale-95 disabled:opacity-60 tv:px-8 tv:py-4 tv:text-xl" disabled={wall.loadingOlder} onclick={() => wall.loadOlder()}>
                {wall.loadingOlder ? TEXT.loadingOlder : TEXT.loadOlder}
              </button>
            </div>
          {/if}
        {/if}
      </div>

      <!-- Overlays: they float over the list, so nothing below them ever moves -->
      {#if wall.queued.length > 0}
        <button
          type="button"
          class="absolute left-1/2 top-2 flex -translate-x-1/2 items-center gap-1.5 bg-neon-red px-3 py-1.5 text-xs font-semibold text-accent-ink shadow-lg transition duration-200 ease-spring hover:bg-neon-red-hover active:scale-95 tv:top-6 tv:gap-3 tv:px-6 tv:py-3 tv:text-xl"
          transition:fly={{ y: ENTER_OFFSET_PX, duration: MOTION_MS }}
          onclick={toTop}
        >
          <ArrowUp class="size-3.5 tv:size-6" aria-hidden="true" />{queuedLabel}
        </button>
      {/if}
      <div role="status" class="pointer-events-none absolute inset-x-0 bottom-2 flex justify-center px-3 tv:bottom-6">
        {#if wall.notice}
          <p class="border border-line-strong bg-card-hover px-3 py-1.5 text-xs text-ink shadow-lg tv:px-6 tv:py-3 tv:text-xl" transition:fly={{ y: -ENTER_OFFSET_PX, duration: MOTION_MS }}>
            {TEXT[wall.notice]}
          </p>
        {/if}
      </div>
    </div>
  </div>

  <!-- COMPOSER: docked at the bottom within thumb reach, a persistent side rail when there is room, a bottom row again on portrait desktops -->
  <form
    class="relative order-2 grid min-h-0 shrink-0 rail:overflow-y-auto rail:touch-pan-y tallscreen:overflow-visible grid-cols-[minmax(0,1fr)_auto] gap-2 border-t border-line bg-app p-2 rail:order-1 rail:w-64 rail:grid-cols-1 rail:content-start rail:gap-3 rail:border-r rail:border-t-0 rail:p-4 short:rail:w-56 short:rail:gap-2 short:rail:p-2 lg:rail:w-80 2xl:rail:w-96 tv:rail:w-[34rem] tv:rail:gap-6 tv:rail:p-8 tallscreen:order-2 tallscreen:rail:w-full tallscreen:grid-cols-[minmax(0,1fr)_auto] tallscreen:border-r-0 tallscreen:border-t"
    aria-labelledby="{uid}-composer"
    onsubmit={onSubmit}
  >
    <div class="col-span-full hidden rail:block short:rail:hidden tallscreen:hidden">
      <h3 id="{uid}-composer" class="text-sm font-semibold text-ink tv:text-2xl">{TEXT.composerTitle}</h3>
      <p class="mt-1 text-xs leading-relaxed text-ink-muted tv:mt-3 tv:text-xl">{TEXT.tagline}</p>
    </div>

    <fieldset class="col-span-full flex min-w-0 flex-wrap gap-1.5 tv:gap-3">
      <legend class="sr-only">{TEXT.moodLegend}</legend>
      {#each WALL_MOODS as mood (mood)}
        {@const MoodIcon = MOOD_ICONS[mood]}
        <label title={TEXT.moods[mood]}>
          <input type="radio" class="peer sr-only" name="{uid}-mood" value={mood} bind:group={wall.mood} onchange={() => wall.draftChanged()} />
          <span class={CHIP_CLASS}>
            <MoodIcon class="size-4 shrink-0 tv:size-7" aria-hidden="true" />
            <span class="max-[359px]:sr-only short:sr-only">{TEXT.moods[mood]}</span>
          </span>
        </label>
      {/each}
    </fieldset>

    <label class="sr-only" for="{uid}-text">{TEXT.textLabel}</label>
    <textarea
      id="{uid}-text"
      class="{FIELD_CLASS} h-14 touch-pan-y resize-none px-2.5 py-1.5 text-sm leading-relaxed rail:h-36 short:rail:h-16 tallscreen:h-24 tv:h-72 tv:px-5 tv:py-4 tv:text-2xl"
      placeholder={TEXT.textPlaceholder}
      enterkeyhint="send"
      autocomplete="off"
      aria-describedby="{uid}-count {uid}-error"
      aria-invalid={wall.error !== '' || wall.textLeft < 0}
      bind:value={wall.text}
      oninput={() => wall.draftChanged()}
      onkeydown={onTextKey}
    ></textarea>

    <button
      type="submit"
      class="flex h-14 w-24 items-center justify-center gap-1.5 bg-neon-red px-2 rail:w-auto tallscreen:w-32 text-sm font-semibold tabular-nums text-accent-ink transition duration-200 ease-spring hover:bg-neon-red-hover active:scale-95 disabled:cursor-not-allowed disabled:bg-card-hover disabled:text-ink-muted rail:order-last rail:h-11 short:rail:h-9 tallscreen:order-none tallscreen:h-24 tv:h-20 tv:gap-3 tv:text-2xl"
      disabled={!wall.canPost}
      title={TEXT.shortcutHint}
    >
      <Send class="size-4 shrink-0 tv:size-7" aria-hidden="true" />{postLabel}
    </button>

    <div class="col-span-full flex min-w-0 items-center gap-2 tv:gap-4">
      <label class="{META_CLASS} shrink-0 font-semibold uppercase tracking-wider" for="{uid}-name">{TEXT.nameLabel}</label>
      <input
        id="{uid}-name"
        class="{FIELD_CLASS} h-8 flex-1 px-2 text-xs tv:h-14 tv:px-4 tv:text-xl"
        placeholder={TEXT.namePlaceholder}
        maxlength={WALL_NAME_MAX}
        autocomplete="nickname"
        bind:value={wall.name}
        oninput={() => wall.draftChanged()}
      />
      <button type="button" class="{ICON_BUTTON_CLASS} border border-line bg-card" aria-label={TEXT.shuffleName} title={TEXT.shuffleName} onclick={() => wall.shuffleName()}>
        <Dices class="size-4 tv:size-7" aria-hidden="true" />
      </button>
      <span id="{uid}-count" class="{META_CLASS} w-7 shrink-0 text-right tabular-nums transition-colors duration-200 tv:w-14 {counterTone}" aria-label={TEXT.counterLabel.replace('{left}', String(wall.textLeft))}>
        {wall.textLeft}
      </span>
    </div>

    <!-- Errors float above the docked composer and get reserved room in the rail, so the layout holds still -->
    <p
      id="{uid}-error"
      role="alert"
      class="absolute inset-x-0 bottom-full border-t border-neon-red bg-neon-red-soft px-3 py-1.5 text-xs leading-snug text-ink empty:hidden rail:static rail:col-span-full rail:min-h-10 rail:border-0 rail:bg-transparent rail:p-0 rail:empty:block short:rail:min-h-8 tallscreen:absolute tallscreen:min-h-0 tallscreen:border-t tallscreen:bg-neon-red-soft tallscreen:px-3 tallscreen:py-1.5 tallscreen:empty:hidden tv:min-h-20 tv:text-xl"
    >{wall.error ? (TEXT.errors[wall.error] ?? TEXT.errors.bad_request) : ''}</p>

    <input type="text" name="website" class="hidden" tabindex="-1" autocomplete="off" aria-hidden="true" bind:value={wall.website} />
  </form>
</section>
