<script>
  import ArrowLeft from "@lucide/svelte/icons/arrow-left";
  import MapPin from "@lucide/svelte/icons/map-pin";
  import Mic from "@lucide/svelte/icons/mic";
  import Phone from "@lucide/svelte/icons/phone";
  import SendHorizontal from "@lucide/svelte/icons/send-horizontal";
  import ShieldCheck from "@lucide/svelte/icons/shield-check";
  import Trash from "@lucide/svelte/icons/trash-2";
  import Video from "@lucide/svelte/icons/video";
  import { onMount, tick } from "svelte";
  import { fly } from "svelte/transition";
  import { CallController, PHASE, canCall } from "./chat/call.js";
  import { createDemoSession } from "./chat/demoSession.js";
  import MediaStage from "./chat/MediaStage.svelte";
  import { MAX_TEXT_LENGTH, MAX_VOICE_SECONDS, MSG, PEER_GONE_TYPES, cleanText, createId } from "./chat/protocol.js";
  import STRINGS from "./chat/strings.json";
  import VoiceNote from "./chat/VoiceNote.svelte";
  import { VoiceAssembler, VoiceRecorder, blobToChunks, canRecordVoice } from "./chat/voiceNotes.js";

  const MAX_MESSAGES = 400;
  const STICK_TO_BOTTOM_PX = 96;
  const TYPING_RESEND_MS = 3000;
  const TYPING_IDLE_MS = 3500;
  const PARTNER_TYPING_EXPIRY_MS = 7000;
  const LIVE_LEVEL_BARS = 20;
  const MIN_LEVEL_PERCENT = 10;
  const SECONDS_PER_MINUTE = 60;
  const MOTION_MS = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 220;
  const BUBBLE_RISE_PX = 14;
  const TIME_FORMAT = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
  const FOCUS_CLASS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neon-red";
  const ICON_BUTTON_CLASS = `grid place-items-center size-11 shrink-0 rounded-full transition-all duration-150 active:scale-90 disabled:opacity-35 disabled:active:scale-100 ${FOCUS_CLASS}`;
  const GHOST_BUTTON_CLASS = `${ICON_BUTTON_CLASS} text-white hover:bg-white/10`;
  const IDLE_CALL = { phase: PHASE.IDLE, camOn: false, micOn: false };

  /**
   * One conversation screen. `session` is the live link to the matched person; with `demo` (or no session)
   * a simulated partner answers on this device instead.
   * @type {{
   *   person: { name: string, city: string },
   *   onLeave?: () => void,
   *   demo?: boolean,
   *   session?: {
   *     send: (type: string, payload: object) => void,
   *     subscribe: (callback: (message: { type: string, payload: any }) => void) => (() => void) | void,
   *     close: () => void,
   *     initiator: boolean,
   *     iceServers?: RTCIceServer[],
   *   } | null,
   * }}
   */
  let { person, onLeave, demo = false, session = null } = $props();

  const name = $derived(person?.name || STRINGS.fallbackName);
  const city = $derived(person?.city || "");
  const isDemo = $derived(demo || !session);
  const text = (template) => template.replaceAll("{name}", name).replaceAll("{city}", city);

  /** @type {{ id: string, kind: 'text' | 'voice' | 'note', mine: boolean, text?: string, url?: string, duration?: number, peaks?: number[], time: string }[]} */
  let messages = $state([]);
  let draft = $state("");
  let partnerTyping = $state(false);
  let ended = $state(false);
  let hasSent = $state(false);
  let recording = $state(false);
  let recordSeconds = $state(0);
  let liveLevels = $state(Array(LIVE_LEVEL_BARS).fill(0));
  let announcement = $state("");
  /** @type {import('./chat/call.js').CallState} */
  let call = $state.raw(IDLE_CALL);

  const callOpen = $derived(call.phase !== PHASE.IDLE);
  const status = $derived(
    ended
      ? STRINGS.statusLeft
      : partnerTyping
        ? STRINGS.statusTyping
        : call.phase === PHASE.ACTIVE
          ? STRINGS.statusInCall
          : STRINGS.statusOnline,
  );
  const recordClock = $derived(
    `${Math.floor(recordSeconds / SECONDS_PER_MINUTE)}:${String(Math.floor(recordSeconds % SECONDS_PER_MINUTE)).padStart(2, "0")}`,
  );

  // Plain (non-reactive) plumbing, created on mount and released in teardown().
  let link;
  let unsubscribe;
  /** @type {CallController | undefined} */
  let calls;
  /** @type {VoiceRecorder | undefined} */
  let recorder;
  const assembler = new VoiceAssembler();
  const seenIds = new Set();
  let closed = false;
  let stickToBottom = true;
  let typingSentAt = 0;
  let typingIdleTimer;
  let partnerTypingTimer;
  /** @type {HTMLElement | undefined} */
  let logElement = $state();
  /** @type {HTMLInputElement | undefined} */
  let inputElement = $state();
  /** @type {HTMLButtonElement | undefined} */
  let recordSendButton = $state();
  /** @type {HTMLButtonElement | undefined} */
  let backButton = $state();

  function send(type, payload = {}) {
    if (closed) return;
    try {
      link.send(type, payload);
    } catch {
      // A dropped link surfaces through the session's own close event; a failed send must not break the UI.
    }
  }

  function addMessage(message) {
    messages.push({ id: createId(), time: TIME_FORMAT.format(new Date()), mine: false, ...message });
    while (messages.length > MAX_MESSAGES) {
      const [dropped] = messages.splice(0, 1);
      if (dropped.url) URL.revokeObjectURL(dropped.url);
    }
  }

  const addNote = (template) => addMessage({ kind: "note", text: text(template) });

  function stopTyping() {
    clearTimeout(typingIdleTimer);
    if (!typingSentAt) return;
    typingSentAt = 0;
    send(MSG.TYPING, { active: false });
  }

  function onDraftInput() {
    if (!draft.trim()) return stopTyping();
    const now = Date.now();
    if (now - typingSentAt > TYPING_RESEND_MS) {
      typingSentAt = now;
      send(MSG.TYPING, { active: true });
    }
    clearTimeout(typingIdleTimer);
    typingIdleTimer = setTimeout(stopTyping, TYPING_IDLE_MS);
  }

  /** @param {string} value */
  function sendText(value) {
    const clean = cleanText(value);
    if (!clean || ended) return;
    const id = createId();
    stopTyping();
    send(MSG.CHAT, { id, text: clean });
    stickToBottom = true;
    hasSent = true;
    addMessage({ id, kind: "text", mine: true, text: clean });
  }

  function onSubmit(event) {
    event.preventDefault();
    sendText(draft);
    draft = "";
    inputElement?.focus();
  }

  async function startRecording() {
    if (recording || ended) return;
    if (!canRecordVoice()) return addNote(STRINGS.recordUnsupported);
    const current = new VoiceRecorder({
      onLevel: (level, seconds) => {
        recordSeconds = seconds;
        liveLevels = [...liveLevels.slice(1), level];
      },
      onLimit: () => finishRecording(true),
    });
    recorder = current;
    recording = true;
    recordSeconds = 0;
    liveLevels = Array(LIVE_LEVEL_BARS).fill(0);
    try {
      await current.start();
    } catch {
      if (recorder === current) {
        recorder = undefined;
        recording = false;
        addNote(STRINGS.recordDenied);
      }
      return;
    }
    // The conversation closed, or the recording was discarded, while the permission prompt was open.
    if (recorder !== current) return current.cancel();
    announcement = STRINGS.recordingAnnounce.replace("{seconds}", String(MAX_VOICE_SECONDS));
    await tick();
    recordSendButton?.focus();
  }

  /** Stops the recorder. @param {boolean} keep send the note rather than discarding it */
  async function finishRecording(keep) {
    const current = recorder;
    if (!current) return;
    recorder = undefined;
    recording = false;
    tick().then(() => inputElement?.focus());
    if (!keep) return current.cancel();
    const note = await current.stop();
    if (closed || ended) return;
    if (!note) return addNote(STRINGS.recordTooShort);

    const id = createId();
    const duration = Number(note.duration.toFixed(2));
    const chunks = await blobToChunks(note.blob);
    chunks.forEach((data, index) => {
      send(MSG.VOICE_NOTE, { id, mime: note.mime, duration, peaks: note.peaks, index, total: chunks.length, data });
    });
    stickToBottom = true;
    hasSent = true;
    addMessage({ id, kind: "voice", mine: true, url: URL.createObjectURL(note.blob), duration, peaks: note.peaks });
  }

  function startCall(video) {
    if (ended || callOpen) return;
    finishRecording(false);
    calls?.request(video);
  }

  function onCallChange(next) {
    const previous = call;
    call = next;
    if (next.notice && next.notice !== previous.notice) addNote(STRINGS.noteCall[next.notice]);
    if (next.phase === PHASE.ACTIVE && previous.phase !== PHASE.ACTIVE) addNote(STRINGS.noteCallStarted);
    if (next.phase === PHASE.INCOMING && previous.phase !== PHASE.INCOMING) {
      announcement = text(next.incomingVideo ? STRINGS.callIncomingVideo : STRINGS.callIncomingVoice);
    }
  }

  /** Releases the microphone, camera, connection, timers and recordings. Safe to call more than once. */
  function teardown() {
    if (closed) return;
    stopTyping();
    closed = true;
    clearTimeout(partnerTypingTimer);
    recorder?.cancel();
    recorder = undefined;
    recording = false;
    calls?.destroy();
    assembler.clear();
    unsubscribe?.();
    try {
      link?.close();
    } catch {
      // Already closed by the other side.
    }
  }

  function partnerLeft() {
    if (ended) return;
    ended = true;
    partnerTyping = false;
    addNote(STRINGS.notePartnerLeft);
    teardown();
    tick().then(() => backButton?.focus());
  }

  function leave() {
    send(MSG.LEAVE, {});
    teardown();
    onLeave?.();
  }

  /** @param {{ type: string, payload: any }} message */
  function receive(message) {
    const { type, payload } = message ?? {};
    if (closed || typeof type !== "string") return;
    if (PEER_GONE_TYPES.includes(type)) return partnerLeft();
    if (calls?.handle(type, payload)) return;

    if (type === MSG.TYPING) {
      partnerTyping = Boolean(payload?.active);
      clearTimeout(partnerTypingTimer);
      if (partnerTyping) partnerTypingTimer = setTimeout(() => (partnerTyping = false), PARTNER_TYPING_EXPIRY_MS);
      return;
    }
    if (type === MSG.CHAT) {
      const clean = cleanText(payload?.text);
      const id = typeof payload?.id === "string" ? payload.id : createId();
      if (!clean || seenIds.has(id)) return;
      seenIds.add(id);
      partnerTyping = false;
      addMessage({ id, kind: "text", text: clean });
      return;
    }
    if (type === MSG.VOICE_NOTE) {
      const note = assembler.accept(payload);
      if (!note || seenIds.has(note.id)) return;
      seenIds.add(note.id);
      addMessage({ id: note.id, kind: "voice", url: URL.createObjectURL(note.blob), duration: note.duration, peaks: note.peaks });
    }
  }

  function onKeydown(event) {
    if (event.key === "Escape" && recording) finishRecording(false);
  }

  function onLogScroll() {
    if (!logElement) return;
    stickToBottom = logElement.scrollHeight - logElement.scrollTop - logElement.clientHeight < STICK_TO_BOTTOM_PX;
  }

  // Follow new messages unless the reader has scrolled up to read older ones.
  $effect(() => {
    if (!messages.length || !logElement || !stickToBottom) return;
    logElement.scrollTo({ top: logElement.scrollHeight, behavior: MOTION_MS ? "smooth" : "auto" });
  });

  // Keep the newest message in view when the log itself resizes: on-screen keyboard, rotation, a call opening.
  $effect(() => {
    if (!logElement) return;
    const element = logElement;
    const observer = new ResizeObserver(() => {
      if (stickToBottom) element.scrollTop = element.scrollHeight;
    });
    observer.observe(element);
    return () => observer.disconnect();
  });

  onMount(() => {
    link = isDemo ? createDemoSession({ name, city }) : session;
    calls = new CallController({
      send,
      polite: !link.initiator,
      iceServers: link.iceServers,
      onChange: onCallChange,
    });
    const result = link.subscribe(receive);
    unsubscribe = typeof result === "function" ? result : undefined;
    const onPageHide = () => send(MSG.LEAVE, {});
    addEventListener("pagehide", onPageHide);

    return () => {
      removeEventListener("pagehide", onPageHide);
      send(MSG.LEAVE, {});
      teardown();
      messages.forEach((message) => message.url && URL.revokeObjectURL(message.url));
    };
  });
</script>

<svelte:window onkeydown={onKeydown} />

<div class="chat relative h-dvh max-h-dvh w-full flex justify-center bg-app text-white overflow-hidden">
  <div class="size-full max-w-7xl flex flex-col xl:border-x border-white/10">
    <!-- HEADER: leave, who you're talking to, call buttons -->
    <header class="flex items-center gap-1.5 sm:gap-3 h-14 short:h-12 2xl:h-16 shrink-0 px-1.5 sm:px-4 border-b border-white/10">
      <button type="button" class={GHOST_BUTTON_CLASS} aria-label={STRINGS.leave} onclick={leave}>
        <ArrowLeft size={20} aria-hidden="true" />
      </button>
      <span
        class="grid place-items-center size-9 short:size-8 shrink-0 rounded-full bg-neon-red/15 border border-neon-red/40 font-semibold md:hidden"
        aria-hidden="true"
      >
        {name.charAt(0).toUpperCase()}
      </span>
      <div class="flex-1 min-w-0">
        <h1 class="flex items-center gap-2 text-sm sm:text-base 2xl:text-lg font-semibold leading-tight">
          <span class="truncate">{name}</span>
          {#if isDemo}
            <span class="shrink-0 px-1.5 py-0.5 rounded-sm border border-demo bg-demo-soft text-[10px] font-semibold uppercase tracking-wider text-demo">
              {STRINGS.demoBadge}
            </span>
          {/if}
        </h1>
        <p class="text-xs 2xl:text-sm text-ink-muted truncate">
          {#if city}<span class="md:hidden">{`${city} · `}</span>{/if}<span class={partnerTyping ? "text-neon-red" : ""}>{status}</span>
        </p>
      </div>
      <button
        type="button"
        class={GHOST_BUTTON_CLASS}
        aria-label={STRINGS.callVoice}
        disabled={ended || callOpen || !canCall()}
        onclick={() => startCall(false)}
      >
        <Phone size={20} aria-hidden="true" />
      </button>
      <button
        type="button"
        class={GHOST_BUTTON_CLASS}
        aria-label={STRINGS.callVideo}
        disabled={ended || callOpen || !canCall()}
        onclick={() => startCall(true)}
      >
        <Video size={20} aria-hidden="true" />
      </button>
    </header>

    <div class="flex-1 min-h-0 flex flex-col short:landscape:flex-row md:flex-row">
      <!-- RAIL: always present from tablet up; on phones it only appears while a call is open -->
      <aside
        class="{callOpen ? 'flex' : 'hidden md:flex'} flex-col shrink-0 w-full short:landscape:w-[42%] md:w-72 lg:w-96 2xl:w-md
          border-b short:landscape:border-b-0 short:landscape:border-r md:border-b-0 md:border-r border-white/10"
      >
        <div class="hidden md:flex short:md:hidden items-center gap-3 p-4 border-b border-white/10">
          <span
            class="grid place-items-center size-12 shrink-0 rounded-full bg-neon-red/15 border border-neon-red/40 text-lg font-semibold"
            aria-hidden="true"
          >
            {name.charAt(0).toUpperCase()}
          </span>
          <div class="min-w-0">
            <p class="font-semibold truncate 2xl:text-lg">{name}</p>
            {#if city}
              <p class="flex items-center gap-1 text-xs 2xl:text-sm text-ink-muted">
                <MapPin size={12} aria-hidden="true" /><span class="truncate">{city}</span>
              </p>
            {/if}
          </div>
        </div>

        <section aria-label={text(STRINGS.callRegion)} class="h-[34dvh] min-h-36 short:landscape:h-full short:landscape:min-h-0 md:h-auto md:flex-1 md:min-h-0">
          {#if callOpen}
            <MediaStage
              {call}
              {name}
              motionMs={MOTION_MS}
              onAccept={(video) => calls?.accept(video)}
              onDecline={() => calls?.decline()}
              onEnd={() => calls?.end()}
              onMic={(on) => calls?.setMic(on)}
              onCamera={(on) => calls?.setCamera(on)}
            />
          {:else}
            <div class="size-full flex flex-col items-center justify-center gap-3 p-4 text-center bg-card/60">
              <p class="text-sm text-ink-muted">{STRINGS.railIdle}</p>
              <div class="flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  class="{ICON_BUTTON_CLASS} border border-white/15 hover:border-neon-red/60 hover:text-neon-red"
                  aria-label={STRINGS.callVoice}
                  disabled={ended || !canCall()}
                  onclick={() => startCall(false)}
                >
                  <Phone size={20} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  class="{ICON_BUTTON_CLASS} border border-white/15 hover:border-neon-red/60 hover:text-neon-red"
                  aria-label={STRINGS.callVideo}
                  disabled={ended || !canCall()}
                  onclick={() => startCall(true)}
                >
                  <Video size={20} aria-hidden="true" />
                </button>
              </div>
            </div>
          {/if}
        </section>

        <div class="hidden md:block short:md:hidden p-4 border-t border-white/10">
          <p class="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider">
            <ShieldCheck size={14} class="text-neon-red" aria-hidden="true" />{STRINGS.railPrivacyTitle}
          </p>
          <p class="mt-1.5 text-xs 2xl:text-sm leading-relaxed text-ink-muted">{STRINGS.railPrivacyBody}</p>
          {#if isDemo}
            <p class="mt-1.5 text-xs 2xl:text-sm leading-relaxed text-ink-muted">{STRINGS.demoHint}</p>
          {/if}
        </div>
      </aside>

      <!-- CONVERSATION -->
      <main class="flex-1 min-w-0 min-h-0 flex flex-col">
        <!-- svelte-ignore a11y_no_noninteractive_tabindex (a scrolling region must be reachable by keyboard) -->
        <div
          bind:this={logElement}
          onscroll={onLogScroll}
          role="log"
          aria-live="polite"
          aria-label={text(STRINGS.logLabel)}
          tabindex="0"
          class="log flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y flex flex-col gap-2 px-3 sm:px-5 py-3 {FOCUS_CLASS} -outline-offset-2"
        >
          <div class="mt-auto py-4 short:py-1 text-center">
            <p class="text-sm 2xl:text-base font-semibold">{text(STRINGS.emptyTitle)}</p>
            <p class="mt-1 text-xs 2xl:text-sm text-ink-muted">{STRINGS.emptyBody}</p>
          </div>

          {#each messages as message (message.id)}
            {#if message.kind === "note"}
              <p class="self-center max-w-[90%] px-3 py-1 rounded-full bg-white/5 text-xs text-ink-muted text-center" in:fly={{ y: BUBBLE_RISE_PX, duration: MOTION_MS }}>
                {message.text}
              </p>
            {:else}
              <div
                class="flex flex-col gap-0.5 max-w-[86%] sm:max-w-[70%] {message.mine ? 'self-end items-end' : 'self-start items-start'}"
                in:fly={{ y: BUBBLE_RISE_PX, duration: MOTION_MS }}
              >
                <span class="sr-only">{message.mine ? STRINGS.you : name}:</span>
                <div
                  class="px-3.5 py-2 rounded-2xl border text-sm 2xl:text-base leading-relaxed
                    {message.mine ? 'rounded-br-sm bg-neon-red/15 border-neon-red/40' : 'rounded-bl-sm bg-card border-white/10'}"
                >
                  {#if message.kind === "voice"}
                    <VoiceNote
                      url={message.url}
                      duration={message.duration}
                      peaks={message.peaks}
                      mine={message.mine}
                      label={message.mine ? STRINGS.voiceMine : text(STRINGS.voiceTheirs)}
                    />
                  {:else}
                    <p class="select-text whitespace-pre-wrap wrap-anywhere">{message.text}</p>
                  {/if}
                </div>
                <time class="px-1 text-[10px] 2xl:text-xs text-ink-muted">{message.time}</time>
              </div>
            {/if}
          {/each}
        </div>

        {#if !hasSent && !ended}
          <ul class="flex flex-wrap gap-2 px-3 sm:px-5 pb-1 short:hidden" aria-label={STRINGS.startersLabel}>
            {#each STRINGS.starters as starter (starter)}
              <li>
                <button
                  type="button"
                  class="min-h-9 px-3 py-1.5 rounded-full border border-white/15 text-xs 2xl:text-sm text-left text-white/90 transition-all duration-150
                    hover:border-neon-red/60 hover:text-white active:scale-95 {FOCUS_CLASS}"
                  onclick={() => sendText(text(starter))}
                >
                  {text(starter)}
                </button>
              </li>
            {/each}
          </ul>
        {/if}

        <!-- Space for the typing line is always reserved so the composer never jumps. -->
        <p class="h-6 shrink-0 px-3 sm:px-5 flex items-center gap-2 text-xs text-ink-muted" aria-hidden="true">
          {#if partnerTyping}
            <span class="dots flex gap-1" in:fly={{ y: 4, duration: MOTION_MS }}><i></i><i></i><i></i></span>
            <span in:fly={{ y: 4, duration: MOTION_MS }}>{text(STRINGS.typingLine)}</span>
          {/if}
        </p>

        {#if ended}
          <div class="flex items-center justify-between gap-3 min-h-16 short:min-h-14 shrink-0 p-2 sm:p-3 border-t border-white/10">
            <p class="pl-2 text-sm text-ink-muted">{text(STRINGS.notePartnerLeft)}</p>
            <button
              bind:this={backButton}
              type="button"
              class="min-h-11 px-4 shrink-0 rounded-full bg-neon-red text-app text-sm font-semibold transition-all duration-150 hover:brightness-110 active:scale-95
                focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
              onclick={leave}
            >
              {STRINGS.endedAction}
            </button>
          </div>
        {:else}
          <form class="flex items-center gap-2 min-h-16 short:min-h-14 shrink-0 p-2 sm:p-3 border-t border-white/10" onsubmit={onSubmit}>
            {#if recording}
              <button type="button" class={GHOST_BUTTON_CLASS} aria-label={STRINGS.recordCancel} onclick={() => finishRecording(false)}>
                <Trash size={20} aria-hidden="true" />
              </button>
              <div class="flex-1 min-w-0 h-11 flex items-center gap-3 px-4 rounded-full bg-card border border-neon-red/40">
                <span class="rec-dot size-2.5 shrink-0 rounded-full bg-neon-red" aria-hidden="true"></span>
                <span class="text-sm tabular-nums">
                  <span class="sr-only">{STRINGS.recordingLabel}</span>{recordClock}
                </span>
                <span class="flex-1 min-w-0 h-6 flex items-center justify-end gap-0.5 overflow-hidden" aria-hidden="true">
                  {#each liveLevels as level, index (index)}
                    <i class="w-1 shrink-0 rounded-full bg-neon-red/80" style:height="{Math.max(level, MIN_LEVEL_PERCENT)}%"></i>
                  {/each}
                </span>
              </div>
              <button
                bind:this={recordSendButton}
                type="button"
                class="{ICON_BUTTON_CLASS} bg-neon-red text-app hover:brightness-110 focus-visible:outline-white"
                aria-label={STRINGS.recordSend}
                onclick={() => finishRecording(true)}
              >
                <SendHorizontal size={20} aria-hidden="true" />
              </button>
            {:else}
              <button type="button" class={GHOST_BUTTON_CLASS} aria-label={STRINGS.recordStart} disabled={callOpen} onclick={startRecording}>
                <Mic size={20} aria-hidden="true" />
              </button>
              <label class="sr-only" for="chat-draft">{text(STRINGS.composerLabel)}</label>
              <input
                id="chat-draft"
                bind:this={inputElement}
                bind:value={draft}
                oninput={onDraftInput}
                onblur={stopTyping}
                type="text"
                maxlength={MAX_TEXT_LENGTH}
                autocomplete="off"
                enterkeyhint="send"
                placeholder={STRINGS.composerPlaceholder}
                class="flex-1 min-w-0 h-11 px-4 rounded-full bg-card border border-white/15 text-base sm:text-sm 2xl:text-base text-white select-text
                  placeholder:text-ink-muted transition-colors duration-150 focus:border-neon-red/70 focus:outline-none focus-visible:outline-2 focus-visible:outline-neon-red"
              />
              <button
                type="submit"
                class="{ICON_BUTTON_CLASS} bg-neon-red text-app hover:brightness-110 focus-visible:outline-white"
                aria-label={STRINGS.send}
                disabled={!draft.trim()}
              >
                <SendHorizontal size={20} aria-hidden="true" />
              </button>
            {/if}
          </form>
        {/if}
      </main>
    </div>
  </div>

  <p class="sr-only" role="status">{announcement}</p>
</div>

<style>
  /* h-dvh needs Chrome 108+; older app-tier browsers fall back to vh. */
  @supports not (height: 100dvh) {
    .chat {
      height: 100vh;
      max-height: 100vh;
    }
  }

  /* The page itself blocks touch gestures and text selection, so the composer opts back in for typing. */
  .chat :global(input) {
    -webkit-user-select: text;
    touch-action: manipulation;
  }

  /* Typing indicator: three dots bouncing in turn. */
  .dots i {
    width: 0.3rem;
    height: 0.3rem;
    border-radius: 9999px;
    background: currentColor;
    animation: dot-bounce 1.1s ease-in-out infinite;
  }

  .dots i:nth-child(2) {
    animation-delay: 0.15s;
  }

  .dots i:nth-child(3) {
    animation-delay: 0.3s;
  }

  @keyframes dot-bounce {
    0%,
    60%,
    100% {
      transform: translateY(0);
      opacity: 0.5;
    }
    30% {
      transform: translateY(-0.2rem);
      opacity: 1;
    }
  }

  /* Recording indicator. */
  .rec-dot {
    animation: rec-blink 1.2s ease-in-out infinite;
  }

  @keyframes rec-blink {
    50% {
      opacity: 0.25;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .dots i,
    .rec-dot {
      animation: none;
    }
  }
</style>
