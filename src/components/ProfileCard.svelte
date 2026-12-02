<script>
  // One simulated person in the discovery carousel. Always wears its Simulated badge: these are never real people.
  import FlaskConical from '@lucide/svelte/icons/flask-conical';
  import Heart from '@lucide/svelte/icons/heart';
  import IdCard from '@lucide/svelte/icons/id-card';
  import MapPin from '@lucide/svelte/icons/map-pin';
  import MessageSquare from '@lucide/svelte/icons/message-square';
  import Mic from '@lucide/svelte/icons/mic';
  import Video from '@lucide/svelte/icons/video';
  import X from '@lucide/svelte/icons/x';
  import TEXT from './text.json';

  // Avatar backdrops, indexed by a profile's tint (1-6). Spelled out so Tailwind sees every class.
  const TINT_CLASSES = ['bg-tint-1', 'bg-tint-2', 'bg-tint-3', 'bg-tint-4', 'bg-tint-5', 'bg-tint-6'];
  const MODE_ICONS = /** @type {Record<string, import('svelte').Component<any>>} */ ({ text: MessageSquare, voice: Mic, video: Video });
  const MODE_LABELS = /** @type {Record<string, string>} */ (TEXT.modes);
  const ACTION_CLASS = 'flex size-9 shrink-0 items-center justify-center border transition-[transform,color,background-color,border-color] duration-200 ease-spring hover:scale-110 active:scale-90 tv:size-14';

  /** @type {{ profile: import('../lib/matching.js').Profile, active: boolean, liked: boolean, onpick: () => void, onopen: () => void, onlike: () => void, onpass: () => void }} */
  let { profile, active, liked, onpick, onopen, onlike, onpass } = $props();

  const status = $derived(profile.online ? TEXT.online : TEXT.offline);
  const viewLabel = $derived(TEXT.viewProfile.replace('{name}', profile.name));
</script>

<article aria-current={active ? 'true' : undefined}
  class="flex h-full max-h-128 w-full origin-center flex-col overflow-hidden border bg-card transition-[transform,opacity,border-color] duration-300 ease-spring short:flex-row tv:max-h-180
    {active ? 'scale-100 border-neon-red opacity-100' : 'scale-[0.93] border-line opacity-55 hover:opacity-80'}">
  <!-- Avatar: an initial on a tint. Pressing it brings this card to the front; on the front card it opens the full profile. -->
  <button type="button" onclick={active ? onopen : onpick} aria-label={active ? viewLabel : TEXT.show.replace('{name}', profile.name)}
    class="relative flex min-h-16 flex-1 items-center justify-center overflow-hidden short:w-24 short:flex-none sm:short:w-32 {TINT_CLASSES[profile.tint - 1] ?? TINT_CLASSES[0]} {profile.online ? '' : 'saturate-50'}">
    <span aria-hidden="true" class="absolute inset-0 bg-radial from-white/10 to-transparent to-70%"></span>
    <span aria-hidden="true" class="font-display text-7xl leading-none text-ink/80 short:text-5xl tv:text-9xl">{profile.name[0]}</span>
    <span class="absolute left-2 top-2 flex items-center gap-1 border border-demo bg-demo-soft px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-demo tv:text-base">
      <FlaskConical class="size-3 tv:size-5" aria-hidden="true" />{TEXT.simulated}
    </span>
  </button>

  <div class="flex min-w-0 flex-col gap-2 border-t border-line p-3 short:flex-1 short:justify-between short:gap-1 short:border-l short:border-t-0 short:p-2.5 tv:gap-4 tv:p-6">
    <div class="min-w-0">
      <!-- The full profile opens from beside the name, on any card, so the row of actions below stays two wide at 320px -->
      <div class="flex items-start justify-between gap-2">
        <h3 class="flex min-w-0 items-baseline gap-2 truncate font-display text-fluid-title leading-tight text-ink">
          <span class="truncate">{profile.name}</span><span class="text-base text-ink-muted tv:text-2xl">{profile.age}</span>
        </h3>
        <button type="button" onclick={onopen} aria-label={viewLabel} title={viewLabel}
          class="{ACTION_CLASS} short:size-7 border-line text-ink-muted hover:border-line-strong hover:text-ink">
          <IdCard class="size-4 tv:size-7" aria-hidden="true" />
        </button>
      </div>
      <p class="mt-1 flex items-center gap-1.5 text-xs text-ink-muted tv:text-lg">
        <span aria-hidden="true" class="size-2 shrink-0 rounded-full {profile.online ? 'bg-online' : 'bg-line-strong'}"></span>
        <span class={profile.online ? 'text-online' : 'text-ink-faint'}>{status}</span>
      </p>
      <p class="mt-1 flex items-center gap-1 truncate text-xs text-ink-muted tv:text-lg">
        <MapPin class="size-3 shrink-0 tv:size-5" aria-hidden="true" /><span class="truncate">{profile.city}, {profile.country}</span>
      </p>
    </div>

    <p class="line-clamp-2 text-xs leading-relaxed text-ink-muted short:hidden tv:text-lg">{profile.bio}</p>
    <ul class="flex flex-wrap gap-1 short:hidden">
      {#each profile.tags as tag (tag)}
        <li class="border border-line px-1.5 py-0.5 text-[10px] text-ink-faint tv:text-base">{tag}</li>
      {/each}
    </ul>

    <div class="flex items-center justify-between gap-2">
      <ul class="flex items-center gap-1.5 text-ink-faint">
        {#each profile.modes as mode (mode)}
          {@const Icon = MODE_ICONS[mode]}
          <li title={MODE_LABELS[mode]}><Icon class="size-4 tv:size-6" aria-label={MODE_LABELS[mode]} /></li>
        {/each}
      </ul>
      <div class="flex gap-1.5">
        <button type="button" onclick={onpass} aria-label={TEXT.pass.replace('{name}', profile.name)}
          class="{ACTION_CLASS} border-line text-ink-muted hover:border-line-strong hover:text-ink">
          <X class="size-4 tv:size-7" aria-hidden="true" />
        </button>
        <button type="button" onclick={onlike} aria-pressed={liked} aria-label={(liked ? TEXT.unlike : TEXT.like).replace('{name}', profile.name)}
          class="{ACTION_CLASS} {liked ? 'border-neon-red bg-neon-red-soft text-neon-red' : 'border-line text-ink-muted hover:border-neon-red hover:text-neon-red'}">
          <Heart class="size-4 tv:size-7 {liked ? 'fill-current' : ''}" aria-hidden="true" />
        </button>
      </div>
    </div>
  </div>
</article>
