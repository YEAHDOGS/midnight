<script>
  // One prompted voice answer: a question, and a recorded answer of up to 30 seconds. Owners pick the
  // question, record, listen back, then save, re-record or delete. Everyone else gets the question and a player.
  import { tick, untrack } from 'svelte';
  import { fade } from 'svelte/transition';
  import Mic from '@lucide/svelte/icons/mic';
  import Square from '@lucide/svelte/icons/square';
  import Play from '@lucide/svelte/icons/play';
  import Check from '@lucide/svelte/icons/check';
  import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import X from '@lucide/svelte/icons/x';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import { AUDIO_MAX_MS, KIND_AUDIO } from './shared/limits.js';
  import { ERROR } from './shared/errors.js';
  import PROMPTS from './shared/prompts.json';
  import { AnswerRecorder, RECORDER_STATE } from './recorder.js';
  import { fill, formatDuration } from './format.js';
  import { BUTTON_CLASS, CONFIRM_WINDOW_MS, DANGER_CLASS, ERROR_CLASS, FIELD_CLASS, ICON_CLASS, LABEL_CLASS, PRIMARY_BUTTON_CLASS } from './ui.js';
  import TEXT from './strings.json';

  const MS_PER_SECOND = 1000;
  const FADE_MS = 200;
  const MAX_SECONDS = AUDIO_MAX_MS / MS_PER_SECOND;
  const BUSY = { UPLOADING: 'uploading', DELETING: 'deleting', OPENING: 'opening' };
  const IDLE_SNAPSHOT = { state: RECORDER_STATE.IDLE, elapsedMs: 0, error: null, blob: null };
  const PRIMARY_SELECTOR = '[data-primary]';

  /**
   * @type {{
   *   slot: number, media: import('./client.js').Media|null, client: import('./client.js').ProfileClient,
   *   editable: boolean, takenPromptId: string|null,
   *   onchange: (media: import('./client.js').Media|null) => void,
   * }}
   */
  let { slot, media, client, editable, takenPromptId, onchange } = $props();

  const fieldId = $props.id();
  /** @type {import('./recorder.js').RecorderSnapshot} */
  let rec = $state(IDLE_SNAPSHOT);
  /** @type {AnswerRecorder|null} */
  let recorder = null;
  let promptId = $state(untrack(() => media?.promptId ?? PROMPTS.find((prompt) => prompt.id !== takenPromptId)?.id ?? PROMPTS[0].id));
  /** True while the owner is recording over a saved answer. */
  let replacing = $state(false);
  /** @type {string|null} */
  let busy = $state(null);
  let error = $state('');
  /** Read out by screen readers when recording starts, stops, saves or is deleted. */
  let announcement = $state('');
  let previewUrl = $state('');
  /** URL of the saved answer once someone asked to hear it. */
  let playUrl = $state('');
  let release = () => {};
  /** True once someone asked to hear the saved answer; a take that was just saved stays quiet. */
  let autoplay = $state(false);
  /** The just-saved take, replayed from memory under its new id. @type {{id: string, url: string}|null} */
  let local = null;
  let confirming = $state(false);
  let confirmTimer = 0;
  /** @type {HTMLElement|undefined} */
  let root = $state();
  let hadFocus = false;

  const number = $derived(slot + 1);
  const composing = $derived(editable && (!media || replacing));
  const stage = $derived(rec.state);
  const isCapturing = $derived(stage === RECORDER_STATE.REQUESTING || stage === RECORDER_STATE.RECORDING || stage === RECORDER_STATE.PROCESSING);
  const shownPromptId = $derived(composing ? promptId : media?.promptId);
  const promptText = $derived(PROMPTS.find((prompt) => prompt.id === shownPromptId)?.text ?? '');
  const elapsedSeconds = $derived(Math.floor(rec.elapsedMs / MS_PER_SECOND));

  /** @param {import('./recorder.js').RecorderSnapshot} snapshot */
  function onRecorderChange(snapshot) {
    const previous = rec.state;
    rec = snapshot;
    if (snapshot.state === previous) return;
    if (snapshot.state === RECORDER_STATE.RECORDING) announcement = fill(TEXT.recordingStarted, { seconds: MAX_SECONDS });
    if (snapshot.state === RECORDER_STATE.READY) announcement = TEXT.recordingStopped;
  }

  // A finished take gets a URL to listen back to, freed as soon as the take is dropped or replaced
  $effect(() => {
    const blob = rec.blob;
    if (!blob) return;
    const takeUrl = URL.createObjectURL(blob);
    previewUrl = takeUrl;
    return () => {
      previewUrl = '';
      if (local?.url !== takeUrl) URL.revokeObjectURL(takeUrl);
    };
  });

  // A different saved answer invalidates whatever was open for the old one
  $effect(() => {
    const id = media?.id ?? null;
    untrack(() => {
      autoplay = false;
      if (local && local.id !== id) {
        URL.revokeObjectURL(local.url);
        local = null;
      }
      if (local) playUrl = local.url;
      if (media) promptId = media.promptId ?? promptId;
    });
    // Teardown sees the previous props, so everything that depends on the new answer happens above
    return () => {
      release();
      release = () => {};
      playUrl = '';
    };
  });

  $effect(() => () => {
    recorder?.destroy();
    clearTimeout(confirmTimer);
    if (local) URL.revokeObjectURL(local.url);
  });

  // The buttons change with every stage. If focus was on one that disappeared, move it to the stage's main action
  $effect.pre(() => {
    void [stage, composing, busy, playUrl];
    hadFocus = Boolean(root?.contains(document.activeElement));
  });
  $effect(() => {
    void [stage, composing, busy, playUrl];
    if (!hadFocus) return;
    tick().then(() => {
      if (root && !root.contains(document.activeElement)) /** @type {HTMLElement|null} */ (root.querySelector(PRIMARY_SELECTOR))?.focus();
    });
  });

  function record() {
    error = '';
    recorder ??= new AnswerRecorder(onRecorderChange);
    recorder.start();
  }

  function discard() {
    recorder?.cancel();
    replacing = false;
    error = '';
  }

  async function save() {
    const blob = rec.blob;
    if (!blob || busy) return;
    error = '';
    busy = BUSY.UPLOADING;
    try {
      const stored = await client.uploadMedia(KIND_AUDIO, slot, blob, { promptId });
      local = { id: stored.id, url: previewUrl };
      onchange(stored);
      recorder?.cancel();
      replacing = false;
      announcement = TEXT.answerSaved;
    } catch (failure) {
      error = /** @type {Error} */ (failure).message || TEXT.mediaFailed;
    } finally {
      busy = null;
    }
  }

  async function play() {
    if (!media || playUrl || busy) return;
    const opening = media;
    error = '';
    busy = BUSY.OPENING;
    try {
      const opened = await client.openMedia(opening);
      if (media?.id !== opening.id) return opened.release();
      release = opened.release;
      autoplay = true;
      playUrl = opened.url;
    } catch {
      error = TEXT.mediaFailed;
    } finally {
      busy = null;
    }
  }

  /** First tap arms, second tap inside the window deletes. */
  async function remove() {
    clearTimeout(confirmTimer);
    if (!confirming) {
      confirming = true;
      confirmTimer = setTimeout(() => (confirming = false), CONFIRM_WINDOW_MS);
      return;
    }
    confirming = false;
    error = '';
    busy = BUSY.DELETING;
    try {
      await client.deleteMedia(KIND_AUDIO, slot);
      onchange(null);
      announcement = TEXT.answerDeleted;
    } catch (failure) {
      if (/** @type {import('./client.js').ProfileError} */ (failure).code === ERROR.NOT_FOUND) onchange(null);
      else error = /** @type {Error} */ (failure).message || TEXT.mediaFailed;
    } finally {
      busy = null;
    }
  }
</script>

<article bind:this={root} class="flex min-w-0 flex-col gap-2.5 border border-line bg-card p-3 tv:gap-5 tv:p-6" aria-busy={busy !== null}>
  {#if composing}
    <label for={fieldId} class={LABEL_CLASS}>{fill(TEXT.question, { n: number })}</label>
    <select id={fieldId} bind:value={promptId} disabled={isCapturing || busy !== null} class="{FIELD_CLASS} scheme-dark disabled:opacity-60">
      {#each PROMPTS as prompt (prompt.id)}
        <option value={prompt.id} disabled={prompt.id === takenPromptId}>{prompt.text}</option>
      {/each}
    </select>
  {:else}
    <h4 class={LABEL_CLASS}>{fill(TEXT.question, { n: number })}</h4>
    <p class="font-display text-base leading-snug text-ink tv:text-2xl">{promptText}</p>
  {/if}

  <!-- One fixed-height stage, so recording, listening and saving never push the page around -->
  <div class="flex min-h-24 flex-col justify-center gap-2 tv:min-h-40">
    {#if composing && stage === RECORDER_STATE.RECORDING}
      <div class="flex items-center gap-2 text-xs text-ink tv:text-xl">
        <span class="size-2.5 animate-pulse bg-neon-red motion-reduce:animate-none" aria-hidden="true"></span>
        <span class="font-semibold">{TEXT.recording}</span>
        <span role="timer" class="ml-auto tabular-nums text-ink-muted">
          {fill(TEXT.timeOf, { elapsed: formatDuration(rec.elapsedMs), max: formatDuration(AUDIO_MAX_MS) })}
        </span>
      </div>
      <div class="h-1.5 overflow-hidden bg-line" role="progressbar" aria-label={TEXT.recording}
        aria-valuemin="0" aria-valuemax={MAX_SECONDS} aria-valuenow={elapsedSeconds}>
        <div class="h-full origin-left bg-neon-red transition-transform duration-100 ease-linear motion-reduce:transition-none"
          style:transform="scaleX({rec.elapsedMs / AUDIO_MAX_MS})"></div>
      </div>
      <button type="button" data-primary onclick={() => recorder?.stop()} class={PRIMARY_BUTTON_CLASS} aria-label={TEXT.stopRecording}>
        <Square class={ICON_CLASS} aria-hidden="true" />{TEXT.stop}
      </button>
    {:else if composing && (stage === RECORDER_STATE.REQUESTING || stage === RECORDER_STATE.PROCESSING)}
      <p class="flex items-center gap-2 text-xs leading-snug text-ink-muted tv:text-xl" role="status">
        <LoaderCircle class="{ICON_CLASS} animate-spin motion-reduce:animate-none" aria-hidden="true" />
        {stage === RECORDER_STATE.REQUESTING ? TEXT.requesting : TEXT.processing}
      </p>
      <button type="button" data-primary onclick={discard} class={BUTTON_CLASS}>
        <X class={ICON_CLASS} aria-hidden="true" />{TEXT.discard}
      </button>
    {:else if composing && stage === RECORDER_STATE.READY}
      <!-- svelte-ignore a11y_media_has_caption -->
      <audio src={previewUrl} controls preload="metadata" aria-label={TEXT.previewAnswer} class="h-10 w-full scheme-dark" in:fade={{ duration: FADE_MS }}></audio>
      <div class="grid grid-cols-3 gap-2">
        <button type="button" data-primary onclick={save} disabled={busy !== null} class={PRIMARY_BUTTON_CLASS} aria-label={TEXT.saveAnswer}>
          {#if busy === BUSY.UPLOADING}
            <LoaderCircle class="{ICON_CLASS} animate-spin motion-reduce:animate-none" aria-hidden="true" />{TEXT.uploading}
          {:else}
            <Check class={ICON_CLASS} aria-hidden="true" />{TEXT.save}
          {/if}
        </button>
        <button type="button" onclick={record} disabled={busy !== null} class={BUTTON_CLASS} aria-label={TEXT.recordAgain}>
          <RotateCcw class={ICON_CLASS} aria-hidden="true" />
        </button>
        <button type="button" onclick={discard} disabled={busy !== null} class={BUTTON_CLASS} aria-label={TEXT.discard}>
          <X class={ICON_CLASS} aria-hidden="true" />
        </button>
      </div>
    {:else if composing}
      {#if stage === RECORDER_STATE.ERROR && rec.error}
        <p class={ERROR_CLASS} role="alert">{TEXT.recorderErrors[rec.error]}</p>
      {/if}
      <div class="grid gap-2 {replacing ? 'grid-cols-[minmax(0,1fr)_auto]' : 'grid-cols-1'}">
        <button type="button" data-primary onclick={record} class={PRIMARY_BUTTON_CLASS}>
          <Mic class={ICON_CLASS} aria-hidden="true" />{stage === RECORDER_STATE.ERROR ? TEXT.retry : TEXT.record}
        </button>
        {#if replacing}
          <button type="button" onclick={discard} class={BUTTON_CLASS} aria-label={TEXT.discard}>
            <X class={ICON_CLASS} aria-hidden="true" />
          </button>
        {/if}
      </div>
      <p class="text-[11px] tabular-nums text-ink-faint tv:text-base">{formatDuration(0)} / {formatDuration(AUDIO_MAX_MS)}</p>
    {:else if media}
      {#if playUrl}
        <!-- svelte-ignore a11y_media_has_caption -->
        <audio src={playUrl} controls {autoplay} preload="metadata" aria-label={fill(TEXT.answerLabel, { n: number })}
          class="h-10 w-full scheme-dark" in:fade={{ duration: FADE_MS }}></audio>
      {:else}
        <button type="button" data-primary onclick={play} disabled={busy !== null} class={BUTTON_CLASS}
          aria-label={fill(TEXT.playAnswer, { duration: formatDuration(media.durationMs) })}>
          {#if busy === BUSY.OPENING}
            <LoaderCircle class="{ICON_CLASS} animate-spin motion-reduce:animate-none" aria-hidden="true" />
          {:else}
            <Play class={ICON_CLASS} aria-hidden="true" />
          {/if}
          <span class="tabular-nums">{formatDuration(media.durationMs)}</span>
        </button>
      {/if}
      {#if editable}
        <div class="grid grid-cols-2 gap-2">
          <button type="button" onclick={() => (replacing = true)} disabled={busy !== null} class={BUTTON_CLASS}>
            <RotateCcw class={ICON_CLASS} aria-hidden="true" />{TEXT.recordAgain}
          </button>
          <button type="button" onclick={remove} disabled={busy !== null} class="{BUTTON_CLASS} {confirming ? DANGER_CLASS : ''}"
            aria-label={confirming ? TEXT.confirmDelete : fill(TEXT.deleteAnswer, { n: number })}>
            <Trash2 class={ICON_CLASS} aria-hidden="true" />{confirming ? TEXT.confirmDelete : busy === BUSY.DELETING ? TEXT.deleting : TEXT.delete}
          </button>
        </div>
      {/if}
    {/if}
  </div>

  {#if error}
    <p class={ERROR_CLASS} role="alert">{error}</p>
  {/if}
  <p class="sr-only" aria-live="polite">{announcement}</p>
</article>
