<script>
  import Mic from "@lucide/svelte/icons/mic";
  import MicOff from "@lucide/svelte/icons/mic-off";
  import Video from "@lucide/svelte/icons/video";
  import VideoOff from "@lucide/svelte/icons/video-off";
  import Phone from "@lucide/svelte/icons/phone";
  import PhoneOff from "@lucide/svelte/icons/phone-off";
  import { fade, scale } from "svelte/transition";
  import { PHASE } from "./call.js";
  import STRINGS from "./strings.json";

  const ICON_SIZE = 20;
  const CONTROL_CLASS =
    "grid place-items-center size-11 shrink-0 rounded-full transition-all duration-150 active:scale-90 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";
  const CONTROL_ON_CLASS = "bg-white/15 text-white hover:bg-white/25";
  const CONTROL_OFF_CLASS = "bg-white text-app";
  const PILL_CLASS =
    "inline-flex items-center justify-center gap-2 min-h-11 px-4 rounded-full text-sm font-semibold transition-all duration-150 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";
  const WAITING_TEXT = {
    [PHASE.PREPARING]: STRINGS.callPreparing,
    [PHASE.OUTGOING]: STRINGS.callOutgoing,
    [PHASE.CONNECTING]: STRINGS.callConnecting,
  };

  /**
   * @type {{
   *   call: import('./call.js').CallState,
   *   name: string,
   *   motionMs: number,
   *   onAccept: (video: boolean) => void,
   *   onDecline: () => void,
   *   onEnd: () => void,
   *   onMic: (on: boolean) => void,
   *   onCamera: (on: boolean) => void,
   * }}
   */
  let { call, name, motionMs, onAccept, onDecline, onEnd, onMic, onCamera } = $props();

  const named = (text) => text.replaceAll("{name}", name);
  const live = $derived(call.phase === PHASE.ACTIVE || call.phase === PHASE.CONNECTING);
  const remoteVideoOn = $derived(call.phase === PHASE.ACTIVE && call.remoteCam);

  /** Keeps a media element playing the given stream. */
  function stream(node, value) {
    const apply = (next) => {
      if (node.srcObject === next) return;
      node.srcObject = next;
      if (next) node.play().catch(() => {});
    };
    apply(value);
    return { update: apply, destroy: () => (node.srcObject = null) };
  }
</script>

<div class="relative size-full min-h-0 overflow-hidden bg-card">
  {#if call.phase === PHASE.INCOMING}
    <div
      class="size-full overflow-y-auto touch-pan-y flex flex-col items-center justify-center-safe gap-3 short:gap-2 p-4 short:p-2 text-center"
      in:fade={{ duration: motionMs }}
    >
      <span class="call-pulse grid place-items-center size-12 shrink-0 short:hidden rounded-full bg-neon-red/15 text-neon-red">
        {#if call.incomingVideo}
          <Video size={ICON_SIZE} aria-hidden="true" />
        {:else}
          <Phone size={ICON_SIZE} aria-hidden="true" />
        {/if}
      </span>
      <div>
        <p class="font-semibold text-sm sm:text-base">
          {named(call.incomingVideo ? STRINGS.callIncomingVideo : STRINGS.callIncomingVoice)}
        </p>
        <p class="text-xs text-ink-muted mt-1 short:hidden">{STRINGS.callIncomingHint}</p>
      </div>
      <div class="flex flex-wrap items-center justify-center gap-2">
        <button type="button" class="{PILL_CLASS} bg-neon-red text-app hover:brightness-110" onclick={() => onAccept(false)}>
          <Phone size={16} aria-hidden="true" />{STRINGS.callAcceptVoice}
        </button>
        {#if call.incomingVideo}
          <button type="button" class="{PILL_CLASS} bg-white text-app hover:brightness-90" onclick={() => onAccept(true)}>
            <Video size={16} aria-hidden="true" />{STRINGS.callAcceptVideo}
          </button>
        {/if}
        <button type="button" class="{PILL_CLASS} border border-white/20 text-white hover:bg-white/10" onclick={onDecline}>
          {STRINGS.callDecline}
        </button>
      </div>
    </div>
  {:else}
    <!-- The partner's stream. It stays mounted for the whole call because it also carries their audio. -->
    <video
      use:stream={call.remoteStream}
      autoplay
      playsinline
      aria-label={named(STRINGS.remoteVideoLabel)}
      class="absolute inset-0 size-full object-cover transition-opacity duration-300 {remoteVideoOn ? 'opacity-100' : 'opacity-0'}"
    ></video>

    {#if !remoteVideoOn}
      <div
        class="absolute inset-0 flex flex-col items-center justify-center gap-3 short:gap-1.5 p-3 pb-18 text-center"
        transition:fade={{ duration: motionMs }}
      >
        <span
          class="grid place-items-center size-16 short:size-10 rounded-full bg-neon-red/15 border border-neon-red/40 text-2xl short:text-base font-semibold
            {call.phase === PHASE.ACTIVE ? "" : "call-pulse"}"
          aria-hidden="true"
        >
          {name.charAt(0).toUpperCase()}
        </span>
        <p class="text-sm text-white/80">
          {call.phase === PHASE.ACTIVE ? name : named(WAITING_TEXT[call.phase] ?? "")}
        </p>
      </div>
    {/if}

    {#if call.phase === PHASE.ACTIVE && !call.remoteMic}
      <p
        class="absolute top-2 left-2 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-app/80 text-xs text-white"
        transition:fade={{ duration: motionMs }}
      >
        <MicOff size={12} aria-hidden="true" />{named(STRINGS.remoteMuted)}
      </p>
    {/if}

    {#if call.camOn}
      <video
        use:stream={call.localStream}
        autoplay
        playsinline
        muted
        aria-label={STRINGS.localVideoLabel}
        class="absolute top-2 right-2 w-1/4 min-w-16 max-w-32 aspect-[3/4] object-cover -scale-x-100 rounded-lg border border-white/20 bg-app shadow-lg"
        transition:scale={{ duration: motionMs, start: 0.8 }}
      ></video>
    {/if}

    <div class="absolute bottom-0 inset-x-0 flex items-center justify-center gap-3 p-3 short:p-2 bg-linear-to-t from-app/90 to-transparent">
      {#if live}
        <button
          type="button"
          class="{CONTROL_CLASS} {call.micOn ? CONTROL_ON_CLASS : CONTROL_OFF_CLASS}"
          aria-label={call.micOn ? STRINGS.micOn : STRINGS.micOff}
          aria-pressed={!call.micOn}
          onclick={() => onMic(!call.micOn)}
        >
          {#if call.micOn}
            <Mic size={ICON_SIZE} aria-hidden="true" />
          {:else}
            <MicOff size={ICON_SIZE} aria-hidden="true" />
          {/if}
        </button>
        <button
          type="button"
          class="{CONTROL_CLASS} {call.camOn ? CONTROL_ON_CLASS : CONTROL_OFF_CLASS}"
          aria-label={call.camOn ? STRINGS.camOn : STRINGS.camOff}
          aria-pressed={call.camOn}
          disabled={call.camBusy}
          onclick={() => onCamera(!call.camOn)}
        >
          {#if call.camOn}
            <Video size={ICON_SIZE} aria-hidden="true" />
          {:else}
            <VideoOff size={ICON_SIZE} aria-hidden="true" />
          {/if}
        </button>
      {/if}
      {#if live}
        <button type="button" class="{CONTROL_CLASS} bg-neon-red text-app hover:brightness-110" aria-label={STRINGS.callEnd} onclick={onEnd}>
          <PhoneOff size={ICON_SIZE} aria-hidden="true" />
        </button>
      {:else}
        <button type="button" class="{PILL_CLASS} bg-neon-red text-app hover:brightness-110" onclick={onEnd}>
          <PhoneOff size={16} aria-hidden="true" />{STRINGS.callCancel}
        </button>
      {/if}
    </div>
  {/if}
</div>

<style>
  /* Soft pulse around the avatar while a call is ringing or connecting. */
  .call-pulse {
    animation: call-pulse 1.6s ease-out infinite;
  }

  @keyframes call-pulse {
    0% {
      box-shadow: 0 0 0 0 var(--color-neon-red-faint);
    }
    100% {
      box-shadow: 0 0 0 1.25rem transparent;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .call-pulse {
      animation: none;
    }
  }
</style>
