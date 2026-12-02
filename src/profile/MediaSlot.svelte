<script>
  // One photo or video slot: shows what is stored, and for the owner uploads, replaces and deletes it.
  import { untrack } from 'svelte';
  import { fade } from 'svelte/transition';
  import ImagePlus from '@lucide/svelte/icons/image-plus';
  import Video from '@lucide/svelte/icons/video';
  import Play from '@lucide/svelte/icons/play';
  import RefreshCw from '@lucide/svelte/icons/refresh-cw';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import { ACCEPT, KIND_PHOTO, KIND_VIDEO, MAX_BYTES } from './shared/limits.js';
  import { ERROR } from './shared/errors.js';
  import { prepareUpload } from './prepare.js';
  import { fill, formatDuration } from './format.js';
  import { CONFIRM_WINDOW_MS, DANGER_CLASS, ERROR_CLASS, ICON_BUTTON_CLASS, ICON_CLASS } from './ui.js';
  import TEXT from './strings.json';

  const BYTES_PER_MB = 1024 * 1024;
  const FADE_MS = 200;
  const BUSY = { PREPARING: 'preparing', UPLOADING: 'uploading', DELETING: 'deleting', OPENING: 'opening' };
  const LABELS = {
    [KIND_PHOTO]: { add: TEXT.addPhoto, replace: TEXT.replacePhoto, remove: TEXT.deletePhoto },
    [KIND_VIDEO]: { add: TEXT.addVideo, replace: TEXT.replaceVideo, remove: TEXT.deleteVideo },
  };

  /**
   * @type {{
   *   kind: 'photo'|'video', slot: number, media: import('./client.js').Media|null,
   *   client: import('./client.js').ProfileClient, editable: boolean, ownerName: string,
   *   onchange: (media: import('./client.js').Media|null) => void,
   * }}
   */
  let { kind, slot, media, client, editable, ownerName, onchange } = $props();

  /** @type {string|null} */
  let busy = $state(null);
  let error = $state('');
  /** URL the element shows: a server file, or the picked file while and after it uploads. @type {string} */
  let url = $state('');
  /** The picked file's object URL, reused for the media it became so it is not downloaded again. @type {{id: string|null, url: string}|null} */
  let local = null;
  /** Frees the current server file URL. */
  let release = () => {};
  /** True once the person asked to play; a video that was just uploaded stays paused. */
  let autoplay = $state(false);
  let confirming = $state(false);
  let confirmTimer = 0;
  /** @type {HTMLInputElement|undefined} */
  let picker = $state();

  const number = $derived(slot + 1);
  const isPhoto = $derived(kind === KIND_PHOTO);
  const labels = $derived(LABELS[kind]);
  const alt = $derived(editable ? fill(TEXT.photoAltOwn, { n: number }) : fill(TEXT.photoAlt, { n: number, name: ownerName }));

  /** Fetches the stored file. Photos load at once; videos wait for a tap, so nothing large moves unasked. */
  async function open() {
    if (!media || url) return;
    const opening = media;
    busy = BUSY.OPENING;
    error = '';
    try {
      const opened = await client.openMedia(opening);
      if (media?.id !== opening.id) return opened.release();
      release = opened.release;
      autoplay = true;
      url = opened.url;
    } catch {
      if (media?.id === opening.id) error = TEXT.mediaFailed;
    } finally {
      if (busy === BUSY.OPENING) busy = null;
    }
  }

  $effect(() => {
    const id = media?.id ?? null;
    // Only a new file id may re-run this; what open() reads and writes must not
    untrack(() => {
      autoplay = false;
      if (local && local.id !== id) {
        URL.revokeObjectURL(local.url);
        local = null;
      }
      if (local) url = local.url;
      else if (id && kind === KIND_PHOTO) open();
    });
    // Teardown sees the previous props, so everything that depends on the new file happens above
    return () => {
      release();
      release = () => {};
      url = '';
    };
  });

  $effect(() => () => {
    clearTimeout(confirmTimer);
    if (local) URL.revokeObjectURL(local.url);
  });

  /** @param {Event & {currentTarget: HTMLInputElement}} event */
  async function pick(event) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file || busy) return;
    error = '';
    busy = BUSY.PREPARING;
    try {
      const blob = await prepareUpload(kind, file);
      busy = BUSY.UPLOADING;
      const stored = await client.uploadMedia(kind, slot, blob);
      // Keep showing the picked file under the new id instead of downloading what was just sent
      local = { id: stored.id, url: URL.createObjectURL(blob) };
      onchange(stored);
    } catch (failure) {
      const { code, message } = /** @type {import('./client.js').ProfileError} */ (failure);
      error = code === ERROR.TOO_LARGE ? fill(TEXT.tooLarge, { mb: Math.floor(MAX_BYTES[kind] / BYTES_PER_MB) }) : message || TEXT.mediaFailed;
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
      await client.deleteMedia(kind, slot);
      onchange(null);
    } catch (failure) {
      // Already gone (deleted from another device) is the outcome that was asked for
      if (/** @type {import('./client.js').ProfileError} */ (failure).code === ERROR.NOT_FOUND) onchange(null);
      else error = /** @type {Error} */ (failure).message || TEXT.mediaFailed;
    } finally {
      busy = null;
    }
  }
</script>

{#snippet actions()}
  <button type="button" onclick={() => picker?.click()} disabled={busy !== null} class={ICON_BUTTON_CLASS} aria-label={fill(labels.replace, { n: number })}>
    <RefreshCw class={ICON_CLASS} aria-hidden="true" />
  </button>
  <button type="button" onclick={remove} disabled={busy !== null} class="{ICON_BUTTON_CLASS} {confirming ? DANGER_CLASS : ''}"
    aria-label={confirming ? TEXT.confirmDelete : fill(labels.remove, { n: number })}>
    <Trash2 class={ICON_CLASS} aria-hidden="true" />
  </button>
{/snippet}

<div class="flex min-w-0 flex-col gap-1">
  <div class="relative overflow-hidden border border-line bg-card {isPhoto ? 'aspect-3/4' : 'aspect-video'}" aria-busy={busy !== null}>
    {#if media && url && isPhoto}
      <img src={url} {alt} draggable="false" class="size-full object-cover" in:fade={{ duration: FADE_MS }} />
    {:else if media && url}
      <!-- svelte-ignore a11y_media_has_caption -->
      <video src={url} controls {autoplay} playsinline preload="metadata" aria-label={fill(TEXT.videoLabel, { n: number })}
        class="size-full bg-app object-contain scheme-dark" in:fade={{ duration: FADE_MS }}></video>
    {:else if media && !isPhoto}
      <button type="button" onclick={open} disabled={busy !== null}
        aria-label={fill(TEXT.playVideo, { n: number, duration: formatDuration(media.durationMs) })}
        class="group flex size-full flex-col items-center justify-center gap-2 text-ink-muted transition-colors duration-200 hover:bg-card-hover hover:text-ink">
        <span class="flex size-12 items-center justify-center border border-line-strong transition-transform duration-200 ease-spring group-hover:scale-110 group-active:scale-95 tv:size-20">
          <Play class="size-5 tv:size-9" aria-hidden="true" />
        </span>
        <span class="text-xs tabular-nums tv:text-xl">{formatDuration(media.durationMs)}</span>
      </button>
    {:else if !media && editable}
      <button type="button" onclick={() => picker?.click()} disabled={busy !== null} aria-label={fill(labels.add, { n: number })}
        class="group flex size-full flex-col items-center justify-center gap-1.5 text-ink-faint transition-colors duration-200 hover:bg-card-hover hover:text-ink">
        {#if isPhoto}
          <ImagePlus class="size-6 transition-transform duration-200 ease-spring group-hover:scale-110 group-active:scale-90 tv:size-10" aria-hidden="true" />
        {:else}
          <Video class="size-6 transition-transform duration-200 ease-spring group-hover:scale-110 group-active:scale-90 tv:size-10" aria-hidden="true" />
        {/if}
        <span class="text-[11px] tabular-nums tv:text-lg" aria-hidden="true">{number}</span>
      </button>
    {/if}

    {#if busy}
      <div class="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-app/80 text-ink" role="status" transition:fade={{ duration: FADE_MS }}>
        <LoaderCircle class="size-6 animate-spin motion-reduce:animate-none tv:size-10" aria-hidden="true" />
        <span class="text-[11px] tv:text-lg">{TEXT[busy]}</span>
      </div>
    {/if}

    {#if media && editable && isPhoto && !busy}
      <div class="absolute right-1 top-1 flex gap-1">{@render actions()}</div>
    {/if}
  </div>

  {#if editable}
    <input bind:this={picker} type="file" accept={ACCEPT[kind]} onchange={pick} class="sr-only" tabindex="-1" aria-hidden="true" />
    {#if !isPhoto}
      <!-- Under the tile, so they never cover the player's own controls; the row keeps its height when empty -->
      <div class="flex min-h-11 justify-end gap-1 tv:min-h-16">
        {#if media}{@render actions()}{/if}
      </div>
    {/if}
    <p class="min-h-4 text-[11px] leading-snug text-neon-red tv:text-base" role="status">{confirming ? TEXT.confirmDelete : ''}</p>
  {/if}
  {#if error}
    <p class={ERROR_CLASS} role="alert">{error}</p>
  {/if}
</div>
