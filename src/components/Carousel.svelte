<script>
  // The discovery carousel: swipe, drag, scroll wheel, arrow keys or the side buttons. The card at the centre is
  // the selected one, first in line for Connect.
  import { untrack } from 'svelte';
  import ChevronLeft from '@lucide/svelte/icons/chevron-left';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import ProfileCard from './ProfileCard.svelte';
  import { carousel } from './carousel.js';
  import TEXT from './text.json';

  const ARROW_CLASS = 'absolute top-1/2 z-10 flex size-9 -translate-y-1/2 items-center justify-center border border-line bg-card text-ink transition-[transform,opacity,border-color] duration-200 ease-spring hover:border-neon-red hover:text-neon-red active:scale-90 disabled:opacity-25 tv:size-16';

  /** @type {{ profiles: import('../lib/matching.js').Profile[], selectedId: string | null, liked: string[], onselect: (id: string | null) => void, onopen: (id: string) => void, onlike: (id: string) => void, onpass: (id: string) => void }} */
  let { profiles, selectedId, liked, onselect, onopen, onlike, onpass } = $props();

  /** @type {import('./carousel.js').CarouselControls | null} */
  let controls = $state.raw(null);
  // Where the selection sat before the list changed, so a passed card hands over to its neighbor
  let lastIndex = 0;

  const index = $derived(profiles.findIndex((profile) => profile.id === selectedId));
  const selected = $derived(profiles[index] ?? null);
  const position = $derived(selected
    ? TEXT.position.replace('{name}', selected.name).replace('{status}', selected.online ? TEXT.online : TEXT.offline)
      .replace('{index}', String(index + 1)).replace('{count}', String(profiles.length))
    : '');

  // The list changed (preferences, a pass, a reset): keep the selected card centred, or select the one that took its place
  $effect(() => {
    const list = profiles;
    const ready = controls;
    untrack(() => {
      let at = list.findIndex((profile) => profile.id === selectedId);
      if (at < 0) {
        at = Math.min(lastIndex, list.length - 1);
        onselect(list[at]?.id ?? null);
      }
      lastIndex = Math.max(at, 0);
      ready?.go(lastIndex, true);
    });
  });

  /** @param {number} at the card the track scrolled to */
  function onindex(at) {
    const profile = profiles[at];
    if (!profile) return;
    lastIndex = at;
    onselect(profile.id);
  }

  /** @param {number} at the card whose full profile was asked for: it comes to the centre, so closing returns to it */
  function open(at) {
    controls?.go(at);
    onopen(profiles[at].id);
  }
</script>

<div class="relative h-full min-h-0">
  <ul use:carousel={{ onindex, onready: (ready) => (controls = ready) }} aria-label={TEXT.carousel}
    class="carousel-track relative flex h-full touch-pan-x items-stretch gap-3 overflow-x-auto overflow-y-hidden py-3 scrollbar-none short:py-2 tv:gap-8 tv:py-8">
    {#each profiles as profile, at (profile.id)}
      <li class="flex w-(--card-w) shrink-0 snap-center items-center">
        <ProfileCard {profile} active={profile.id === selectedId} liked={liked.includes(profile.id)}
          onpick={() => controls?.go(at)} onopen={() => open(at)} onlike={() => onlike(profile.id)} onpass={() => onpass(profile.id)} />
      </li>
    {/each}
  </ul>

  <button type="button" class="{ARROW_CLASS} left-1 sm:left-3" aria-label={TEXT.previous} disabled={index <= 0} onclick={() => controls?.go(index - 1)}>
    <ChevronLeft class="size-5 tv:size-9" aria-hidden="true" />
  </button>
  <button type="button" class="{ARROW_CLASS} right-1 sm:right-3" aria-label={TEXT.next} disabled={index >= profiles.length - 1} onclick={() => controls?.go(index + 1)}>
    <ChevronRight class="size-5 tv:size-9" aria-hidden="true" />
  </button>
  <p class="sr-only" aria-live="polite">{position}</p>
</div>
