<script>
  // Live Callers: people who have explicitly made themselves available for a voice call, each with a short
  // topic. The visitor can go live with their own topic, invite one caller, and answer invitations. A call
  // exists only after both sides said yes; then onMatched hands the shell the person and a session for Chat.
  // No microphone is touched here. In the demo every caller and invitation is simulated (src/callers/demo.js).
  import { onDestroy } from 'svelte';
  import { flip } from 'svelte/animate';
  import { fade, fly } from 'svelte/transition';
  import FlaskConical from '@lucide/svelte/icons/flask-conical';
  import MapPin from '@lucide/svelte/icons/map-pin';
  import MicOff from '@lucide/svelte/icons/mic-off';
  import Phone from '@lucide/svelte/icons/phone';
  import PhoneIncoming from '@lucide/svelte/icons/phone-incoming';
  import PhoneOff from '@lucide/svelte/icons/phone-off';
  import Radio from '@lucide/svelte/icons/radio';
  import X from '@lucide/svelte/icons/x';
  import { createDemoCallers } from './callers/demo.js';
  import { INVITE_PENDING, NOTICE_MS, STATUS, createLiveCallers, emptyState } from './callers/live.js';
  import TEXT from './callers/strings.json';

  // Mirrors MAX_NAME_LENGTH and MAX_TOPIC_LENGTH in api/callers/core.js
  const MAX_NAME_LENGTH = 24;
  const MAX_TOPIC_LENGTH = 80;
  // Live and demo keep separate drafts so the demo never touches what the live screen remembers
  const DRAFT_KEY = 'mn_callers';
  const DEMO_DRAFT_KEY = 'mn_callers_demo';
  // The shell's saved profile (src/lib/session.svelte.js), read once to prefill the name
  const SHELL_PROFILE_KEY = 'mn_profile';
  const ERROR_NAME_REQUIRED = 'name-required';
  const ERROR_TOPIC_REQUIRED = 'topic-required';
  const CLOCK_TICK_MS = 30000;
  const MS_PER_MINUTE = 60000;
  const MOTION_MS = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 220;
  const ENTER_OFFSET_PX = 10;
  const NAME_INPUT_ID = 'callers-name';
  const TOPIC_INPUT_ID = 'callers-topic';
  const TITLE_ID = 'callers-title';
  // Avatar backdrops, picked by a stable hash of the caller's id
  const TINT_CLASSES = ['bg-tint-1', 'bg-tint-2', 'bg-tint-3', 'bg-tint-4', 'bg-tint-5', 'bg-tint-6'];
  const INPUT_CLASS = 'h-10 w-full min-w-0 border border-line bg-card px-3 text-sm text-ink select-text placeholder:text-ink-faint transition-[border-color,opacity] duration-200 hover:border-line-strong focus:border-neon-red focus:outline-none read-only:opacity-60 short:h-9 tv:h-16 tv:px-5 tv:text-2xl';
  const LABEL_CLASS = 'text-[11px] font-semibold uppercase tracking-widest text-ink-faint tv:text-lg';
  const ACTION_CLASS = 'flex shrink-0 items-center justify-center gap-2 border border-line px-3 py-2 text-xs font-semibold text-ink transition-[transform,border-color,background-color,opacity] duration-200 ease-spring hover:border-line-strong hover:bg-card-hover active:scale-95 disabled:pointer-events-none disabled:opacity-35 tv:px-6 tv:py-4 tv:text-xl';
  const PRIMARY_ACTION_CLASS = 'flex shrink-0 items-center justify-center gap-2 border border-neon-red bg-neon-red px-3 py-2 text-xs font-bold text-accent-ink transition-[transform,background-color,opacity] duration-200 ease-spring hover:bg-neon-red-hover active:scale-95 disabled:pointer-events-none disabled:opacity-35 tv:px-6 tv:py-4 tv:text-xl';
  const ICON_CLASS = 'size-3.5 shrink-0 tv:size-6';

  /**
   * @typedef {{name: string, city: string, topic?: string}} Person
   * @type {{ demo?: boolean, onMatched: (match: {person: Person, session: any}) => void }}
   */
  let { demo = false, onMatched } = $props();

  /** @param {string} key */
  function readStored(key) {
    try {
      return JSON.parse(localStorage.getItem(key) ?? 'null') ?? {};
    } catch {
      return {};
    }
  }

  const draftKey = () => (demo ? DEMO_DRAFT_KEY : DRAFT_KEY);
  const draft = readStored(draftKey());
  let name = $state(String(draft.name || readStored(SHELL_PROFILE_KEY).name || '').slice(0, MAX_NAME_LENGTH));
  let topic = $state(String(draft.topic || '').slice(0, MAX_TOPIC_LENGTH));

  /** @type {import('./callers/live.js').CallersState} */
  let room = $state.raw(emptyState());
  /** Set while a call this screen started is running; the room is left until the visitor comes back. @type {Person|null} */
  let inCallWith = $state(null);
  /** A rejection raised on this screen before anything is sent. @type {string|null} */
  let localError = $state(null);
  let clock = $state(Date.now());
  /** @type {HTMLInputElement|undefined} */
  let nameInput = $state();
  /** @type {HTMLInputElement|undefined} */
  let topicInput = $state();
  /** @type {import('./callers/live.js').CallersClient|null} */
  let client = null;
  /** @type {ReturnType<typeof setTimeout>|undefined} */
  let localErrorTimer;

  const live = $derived(room.me.available);
  const online = $derived(room.status === STATUS.ONLINE);
  const pendingTo = $derived(room.outgoing?.status === INVITE_PENDING ? room.outgoing.to : null);
  const invitation = $derived(room.incoming[0] ?? null);
  const errorCode = $derived(localError ?? room.error);
  const notice = $derived(errorCode ? (/** @type {Record<string, string>} */ (TEXT.errors)[errorCode] ?? TEXT.errors['bad-frame']) : '');
  const countLabel = $derived.by(() => {
    if (room.status === STATUS.CONNECTING) return TEXT.connecting;
    if (room.status === STATUS.OFFLINE) return TEXT.offline;
    if (room.callers.length === 0) return TEXT.countNone;
    return room.callers.length === 1 ? TEXT.countOne : TEXT.countMany.replace('{n}', String(room.callers.length));
  });

  /** Joins the room. Also used to come back after a call, which consumed the previous client. */
  function enter() {
    inCallWith = null;
    const options = {
      /** @param {{person: Person, session: any}} match */
      onMatched(match) {
        inCallWith = match.person;
        onMatched(match);
      },
    };
    client = demo ? createDemoCallers(options) : createLiveCallers(options);
    client.subscribe((state) => (room = state));
  }
  enter();

  const clockTimer = setInterval(() => (clock = Date.now()), CLOCK_TICK_MS);
  onDestroy(() => {
    clearInterval(clockTimer);
    clearTimeout(localErrorTimer);
    // Leaves the list and ends any invitation; a call already handed to the shell is not touched
    client?.destroy();
  });

  /** Shows a rejection and puts the cursor where it can be fixed. @param {string} code @param {HTMLInputElement|undefined} input */
  function refuse(code, input) {
    clearTimeout(localErrorTimer);
    localError = code;
    localErrorTimer = setTimeout(() => (localError = null), NOTICE_MS);
    input?.focus();
  }

  function saveDraft() {
    try {
      localStorage.setItem(draftKey(), JSON.stringify({ name: name.trim(), topic: topic.trim() }));
    } catch {
      // Storage blocked or full: the screen still works, it just won't remember
    }
  }

  /** @param {SubmitEvent} event */
  function toggleLive(event) {
    event.preventDefault();
    if (live) return client?.goUnavailable();
    if (!name.trim()) return refuse(ERROR_NAME_REQUIRED, nameInput);
    if (!topic.trim()) return refuse(ERROR_TOPIC_REQUIRED, topicInput);
    saveDraft();
    client?.goAvailable({ name: name.trim(), topic: topic.trim() });
  }

  /** @param {import('./callers/live.js').Caller} caller */
  function invite(caller) {
    if (!name.trim()) return refuse(ERROR_NAME_REQUIRED, nameInput);
    saveDraft();
    client?.invite(caller.id, name.trim());
  }

  /** @param {string} id */
  function tintOf(id) {
    let hash = 0;
    for (const character of id) hash = (hash + character.charCodeAt(0)) % TINT_CLASSES.length;
    return TINT_CLASSES[hash];
  }

  /** @param {number} since */
  function liveFor(since) {
    const minutes = Math.floor((clock - since) / MS_PER_MINUTE);
    return minutes < 1 ? TEXT.liveNow : TEXT.liveFor.replace('{n}', String(minutes));
  }

  /** How a caller's card should read right now: the outcome of the visitor's invitation, or nothing. @param {string} id */
  function outcomeFor(id) {
    if (room.outgoing?.to !== id) return '';
    if (room.outgoing.status === INVITE_PENDING) return TEXT.ringing;
    return /** @type {Record<string, string>} */ (TEXT.outcomes)[room.outgoing.status] ?? '';
  }

  /** An invitation's whole lifetime, for the draining bar; fixed per invitation so a re-render never restarts it. @param {{expiresAt?: number, sentAt?: number}} invite */
  function lifetimeMs(invite) {
    return Math.max(0, (invite.expiresAt ?? 0) - (invite.sentAt ?? 0));
  }
</script>

<section
  class="relative mx-auto grid h-full min-h-0 w-full max-w-7xl grid-cols-1 grid-rows-[auto_minmax(0,1fr)] overflow-hidden bg-app text-ink rail:grid-cols-[minmax(14rem,21rem)_minmax(0,1fr)] rail:grid-rows-1 rail:border-x rail:border-line tv:max-w-none tv:grid-cols-[32rem_minmax(0,1fr)] ultrawide:max-w-none tallscreen:grid-cols-1 tallscreen:grid-rows-[auto_minmax(0,1fr)]"
  aria-labelledby={TITLE_ID}
>
  <!-- YOUR SIDE: who you are, your topic, and the one switch that lists you -->
  <div class="flex min-h-0 flex-col gap-3 border-b border-line p-3 short:gap-2 short:p-2 sm:p-4 rail:overflow-y-auto rail:border-b-0 rail:border-r rail:touch-pan-y tv:gap-6 tv:p-8 tallscreen:border-b tallscreen:border-r-0">
    <header class="flex items-center justify-between gap-2">
      <h2 id={TITLE_ID} class="font-display text-fluid-title leading-none text-ink">{TEXT.title}</h2>
      {#if demo}
        <span class="flex items-center gap-1.5 border border-demo/40 bg-demo-soft px-2 py-1 text-[11px] font-semibold text-demo tv:px-4 tv:py-2 tv:text-lg">
          <FlaskConical class={ICON_CLASS} aria-hidden="true" />{TEXT.simulated}
        </span>
      {/if}
    </header>
    <p class="text-xs leading-relaxed text-ink-muted short:hidden tv:text-xl">{demo ? TEXT.simulatedHint : TEXT.lead}</p>

    <form class="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-2 rail:grid-cols-1 tv:gap-4 tallscreen:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto]" onsubmit={toggleLive} novalidate>
      <label class="flex min-w-0 flex-col gap-1" for={NAME_INPUT_ID}>
        <span class={LABEL_CLASS}>{TEXT.nameLabel}</span>
        <input id={NAME_INPUT_ID} bind:this={nameInput} bind:value={name} class={INPUT_CLASS} type="text" maxlength={MAX_NAME_LENGTH} autocomplete="nickname" enterkeyhint="next" placeholder={TEXT.namePlaceholder} readonly={live} />
      </label>
      <label class="flex min-w-0 flex-col gap-1" for={TOPIC_INPUT_ID}>
        <span class="{LABEL_CLASS} flex justify-between gap-2">
          {TEXT.topicLabel}
          <span class="tabular-nums" aria-hidden="true">{topic.length}/{MAX_TOPIC_LENGTH}</span>
        </span>
        <input id={TOPIC_INPUT_ID} bind:this={topicInput} bind:value={topic} class={INPUT_CLASS} type="text" maxlength={MAX_TOPIC_LENGTH} autocomplete="off" enterkeyhint="go" placeholder={TEXT.topicPlaceholder} readonly={live} />
      </label>
      <button
        type="submit"
        class="{live ? ACTION_CLASS : PRIMARY_ACTION_CLASS} col-span-full h-10 uppercase tracking-widest short:h-9 tv:h-16 tallscreen:col-span-1 tallscreen:self-end"
        disabled={!online}
        aria-pressed={live}
      >
        {#if live}<PhoneOff class={ICON_CLASS} aria-hidden="true" />{TEXT.stop}{:else}<Radio class={ICON_CLASS} aria-hidden="true" />{TEXT.goLive}{/if}
      </button>
    </form>

    <!-- One fixed-height line for status and rejections, so nothing below it moves -->
    <p class="flex h-4 items-center gap-2 text-[11px] leading-none tv:h-8 tv:text-lg" role="status" aria-live="polite">
      {#if notice}
        <span class="truncate font-semibold text-neon-red" in:fade={{ duration: MOTION_MS }}>{notice}</span>
      {:else}
        <span class="relative flex size-2 shrink-0 tv:size-3">
          {#if live}<span class="callers-ping absolute inset-0 bg-online"></span>{/if}
          <span class="relative size-full {live ? 'bg-online' : 'bg-ink-faint'}"></span>
        </span>
        <span class="truncate {live ? 'text-online' : 'text-ink-faint'}">{live ? TEXT.youAreLive : TEXT.youAreOff}</span>
      {/if}
    </p>

    <p class="mt-auto flex items-start gap-2 border-t border-line pt-3 text-[11px] leading-relaxed text-ink-faint short:hidden tv:pt-6 tv:text-lg">
      <MicOff class="{ICON_CLASS} mt-0.5" aria-hidden="true" />{TEXT.consent}
    </p>
  </div>

  <!-- THEIR SIDE: everyone live right now -->
  <div class="flex min-h-0 min-w-0 flex-col">
    <p class="flex items-center gap-2 border-b border-line px-3 py-2 text-[11px] font-semibold uppercase tracking-widest text-ink-muted short:py-1.5 sm:px-4 tv:px-8 tv:py-4 tv:text-lg" aria-live="polite">
      <Radio class="{ICON_CLASS} {online ? 'text-online' : 'text-ink-faint'}" aria-hidden="true" />{countLabel}
    </p>

    <div class="relative min-h-0 flex-1">
      <ul class="grid h-full auto-rows-min grid-cols-1 content-start gap-px overflow-y-auto overscroll-contain bg-line touch-pan-y sm:grid-cols-2 rail:grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 tv:grid-cols-3 ultrawide:grid-cols-4 tallscreen:grid-cols-2 {invitation ? 'pb-36 tv:pb-64' : ''}">
        {#each room.callers as caller (caller.id)}
          {@const ringing = pendingTo === caller.id}
          {@const outcome = outcomeFor(caller.id)}
          <li
            class="relative flex min-w-0 flex-col gap-2 overflow-hidden bg-app p-3 transition-colors duration-200 hover:bg-card sm:p-4 tv:gap-4 tv:p-8"
            animate:flip={{ duration: MOTION_MS }}
            in:fly={{ y: ENTER_OFFSET_PX, duration: MOTION_MS }}
            out:fade={{ duration: MOTION_MS }}
          >
            <div class="flex min-w-0 items-center gap-3">
              <span class="flex size-10 shrink-0 items-center justify-center font-display text-lg text-ink tv:size-20 tv:text-4xl {tintOf(caller.id)}" aria-hidden="true">{caller.name.charAt(0).toUpperCase()}</span>
              <div class="min-w-0 flex-1">
                <h3 class="flex items-center gap-2 truncate font-display text-base leading-tight text-ink tv:text-3xl">
                  <span class="truncate">{caller.name}</span>
                  {#if demo}<span class="shrink-0 border border-demo/40 px-1 font-sans text-[10px] font-semibold uppercase tracking-wider text-demo tv:text-base">{TEXT.simulated}</span>{/if}
                </h3>
                <p class="flex items-center gap-1 truncate text-[11px] text-ink-faint tv:text-lg">
                  <MapPin class="size-3 shrink-0 tv:size-5" aria-hidden="true" />
                  <span class="truncate">{caller.city || TEXT.unknownCity} · {liveFor(caller.since)}</span>
                </p>
              </div>
              {#if ringing}
                <button type="button" class={ACTION_CLASS} aria-label={TEXT.cancelLabel.replace('{name}', caller.name)} onclick={() => client?.cancelInvite()}>
                  <X class={ICON_CLASS} aria-hidden="true" />{TEXT.cancel}
                </button>
              {:else}
                <button type="button" class={PRIMARY_ACTION_CLASS} disabled={!online || pendingTo !== null} aria-label={TEXT.inviteLabel.replace('{name}', caller.name)} onclick={() => invite(caller)}>
                  <Phone class={ICON_CLASS} aria-hidden="true" />{TEXT.invite}
                </button>
              {/if}
            </div>
            <p class="line-clamp-2 min-h-10 text-sm leading-snug text-ink select-text tv:min-h-20 tv:text-2xl">{caller.topic}</p>
            <!-- Reserved line: how the visitor's invitation to this caller is going -->
            <p class="h-4 truncate text-[11px] font-semibold leading-none tv:h-8 tv:text-lg {ringing ? 'text-online' : 'text-ink-muted'}" aria-live="polite">{outcome}</p>
            {#if ringing && room.outgoing}
              <span class="callers-drain absolute inset-x-0 bottom-0 h-0.5 bg-online tv:h-1" style:animation-duration="{lifetimeMs(room.outgoing)}ms"></span>
            {/if}
          </li>
        {/each}
      </ul>

      {#if room.callers.length === 0 && room.status !== STATUS.CONNECTING}
        <div class="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 p-6 text-center" role="status" transition:fade={{ duration: MOTION_MS }}>
          <Radio class="size-8 text-neon-red short:size-5 tv:size-14" aria-hidden="true" />
          <h3 class="font-display text-fluid-title leading-tight text-ink">{online ? TEXT.emptyTitle : TEXT.offlineTitle}</h3>
          <p class="max-w-sm text-sm leading-relaxed text-ink-muted short:text-xs tv:max-w-2xl tv:text-xl">{online ? TEXT.emptyBody : TEXT.offlineBody}</p>
        </div>
      {/if}

      <!-- An invitation rises over the list, within thumb reach, without moving anything under it -->
      {#if invitation}
        {#key invitation.id}
          <div
            class="absolute inset-x-0 bottom-0 flex flex-col gap-2 overflow-hidden border-t border-neon-red bg-card p-3 sm:inset-x-auto sm:right-4 sm:bottom-4 sm:w-96 sm:border tv:w-[44rem] tv:gap-5 tv:p-8"
            role="alert"
            transition:fly={{ y: ENTER_OFFSET_PX * 4, duration: MOTION_MS }}
          >
            <p class="flex items-center gap-2 font-display text-base leading-tight text-ink tv:text-3xl">
              <PhoneIncoming class="size-4 shrink-0 text-neon-red tv:size-8" aria-hidden="true" />
              <span class="truncate">{TEXT.incomingTitle.replace('{name}', invitation.from.name)}</span>
              {#if demo}<span class="shrink-0 border border-demo/40 px-1 font-sans text-[10px] font-semibold uppercase tracking-wider text-demo tv:text-base">{TEXT.simulated}</span>{/if}
            </p>
            <p class="truncate text-xs text-ink-muted tv:text-xl">
              {invitation.from.city || TEXT.unknownCity} · {TEXT.incomingAbout.replace('{topic}', room.me.topic)}
            </p>
            <div class="flex items-center gap-2">
              <button type="button" class="{PRIMARY_ACTION_CLASS} flex-1" onclick={() => client?.respond(invitation.id, true)}>
                <Phone class={ICON_CLASS} aria-hidden="true" />{TEXT.accept}
              </button>
              <button type="button" class="{ACTION_CLASS} flex-1" onclick={() => client?.respond(invitation.id, false)}>
                <X class={ICON_CLASS} aria-hidden="true" />{TEXT.decline}
              </button>
              {#if room.incoming.length > 1}
                <span class="shrink-0 text-[11px] text-ink-faint tv:text-lg">{TEXT.moreWaiting.replace('{n}', String(room.incoming.length - 1))}</span>
              {/if}
            </div>
            <span class="callers-drain absolute inset-x-0 bottom-0 h-0.5 bg-neon-red tv:h-1" style:animation-duration="{lifetimeMs(invitation)}ms"></span>
          </div>
        {/key}
      {/if}
    </div>
  </div>

  <!-- Only seen if the shell keeps this screen mounted during the call it started -->
  {#if inCallWith}
    <div class="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-app p-6 text-center" role="status" transition:fade={{ duration: MOTION_MS }}>
      <Phone class="size-8 text-online short:size-5 tv:size-14" aria-hidden="true" />
      <h3 class="font-display text-fluid-title leading-tight text-ink">{TEXT.inCallTitle.replace('{name}', inCallWith.name)}</h3>
      <p class="text-sm text-ink-muted short:text-xs tv:text-xl">{TEXT.inCallBody}</p>
      <button type="button" class={ACTION_CLASS} onclick={enter}>{TEXT.backToCallers}</button>
    </div>
  {/if}
</section>

<style>
  /* The time left on an invitation, drained from full to empty over its remaining lifetime */
  .callers-drain {
    transform-origin: left;
    animation: callers-drain linear forwards;
  }

  @keyframes callers-drain {
    to {
      transform: scaleX(0);
    }
  }

  /* The pulse behind the dot that says the visitor is listed */
  .callers-ping {
    animation: callers-ping 1.6s ease-out infinite;
  }

  @keyframes callers-ping {
    to {
      transform: scale(2.6);
      opacity: 0;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .callers-ping {
      animation: none;
    }
  }
</style>
