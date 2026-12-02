<script module>
  // Only one voice message plays at a time: starting one pauses whichever was playing.
  /** @type {HTMLAudioElement | null} */
  let playing = null
</script>

<script>
  import Play from "@lucide/svelte/icons/play";
  import Pause from "@lucide/svelte/icons/pause";
  import { onMount } from "svelte";
  import STRINGS from "./strings.json";

  const SECONDS_PER_MINUTE = 60;
  const MIN_BAR_PERCENT = 12;
  const FULL_PERCENT = 100;

  /** @type {{ url: string, duration: number, peaks: number[], mine?: boolean, label: string }} */
  let { url, duration, peaks, mine = false, label } = $props();

  /** @type {HTMLAudioElement | undefined} */
  let audio;
  let isPlaying = $state(false);
  let position = $state(0);
  let failed = $state(false);
  let frame = 0;

  // Recorded WebM files report an infinite duration, so the measured one sent with the note is used instead.
  const total = $derived(Math.max(duration, position, 1));
  const playedBars = $derived(Math.round((position / total) * peaks.length));
  const shown = $derived(isPlaying || position > 0 ? position : duration);
  const clock = $derived(
    `${Math.floor(shown / SECONDS_PER_MINUTE)}:${String(Math.floor(shown % SECONDS_PER_MINUTE)).padStart(2, "0")}`,
  );

  function follow() {
    position = audio?.currentTime ?? 0;
    if (isPlaying) frame = requestAnimationFrame(follow);
  }

  function toggle() {
    if (!audio || failed) return;
    if (isPlaying) return audio.pause();
    if (playing && playing !== audio) playing.pause();
    playing = audio;
    audio.play().catch(() => (failed = true));
  }

  onMount(() => {
    const element = new Audio(url);
    audio = element;
    element.preload = "metadata";
    element.onplay = () => {
      isPlaying = true;
      follow();
    };
    element.onpause = () => (isPlaying = false);
    element.onended = () => {
      isPlaying = false;
      position = 0;
      element.currentTime = 0;
    };
    element.onerror = () => (failed = true);
    return () => {
      cancelAnimationFrame(frame);
      element.onplay = element.onpause = element.onended = element.onerror = null;
      element.pause();
      element.removeAttribute("src");
      if (playing === element) playing = null;
    };
  });
</script>

<div class="flex flex-col gap-1">
  <div class="flex items-center gap-2.5" role="group" aria-label={label}>
    <button
      type="button"
      onclick={toggle}
      disabled={failed}
      aria-label={isPlaying ? STRINGS.voicePause : STRINGS.voicePlay}
      class="grid place-items-center size-11 shrink-0 rounded-full transition-transform duration-150 active:scale-90 disabled:opacity-40
        focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white
        {mine ? 'bg-neon-red text-app' : 'bg-white/10 text-white hover:bg-white/20'}"
    >
      {#if isPlaying}
        <Pause size={18} aria-hidden="true" />
      {:else}
        <Play size={18} aria-hidden="true" />
      {/if}
    </button>
    <div class="flex items-center gap-0.5 h-8 flex-1 min-w-20 max-w-48" aria-hidden="true">
      {#each peaks as peak, index (index)}
        <span
          class="flex-1 rounded-full transition-colors duration-150 {index < playedBars ? 'bg-neon-red' : 'bg-white/30'}"
          style:height="{Math.max(peak, MIN_BAR_PERCENT)}%"
        ></span>
      {/each}
    </div>
    <span class="text-xs tabular-nums text-ink-muted w-8 text-right">{clock}</span>
  </div>
  {#if failed}
    <p class="text-xs text-ink-muted" role="alert">{STRINGS.voiceError}</p>
  {/if}
</div>
