<script>
  // A simulated person's full profile, read-only, opened from their discovery card. It joins two modules without
  // changing either: src/Profile.svelte shows the profile, and src/compat's public projection shows the answers
  // that person made public, already filtered for this viewer. Nothing private reaches this file.
  import FlaskConical from '@lucide/svelte/icons/flask-conical';
  import { CompatPublic } from '../compat/index.js';
  import Profile from '../Profile.svelte';
  import TEXT from './hub.json';

  // Everywhere but a short, narrow window (a small phone, a 320px square), where the profile needs the height
  const ROOMY_QUERY = '(min-height: 641px), (min-width: 560px)';
  const CLOSE_KEY = 'Escape';

  /**
   * @type {{
   *   person: { id: string, name: string },
   *   client: import('../profile/client.js').ProfileClient,
   *   compat: import('../compat/compat.svelte.js').Compat,
   *   onback: () => void,
   * }}
   */
  let { person, client, compat, onback } = $props();

  // Unfolded where there is room; one press away where there is not
  const startsOpen = matchMedia(ROOMY_QUERY).matches;
  const view = $derived(compat.demoPublic(person.id));
  const title = $derived(TEXT.person.shared.replace('{name}', person.name));

  /** Keyboard and screen-reader users land on Back, the first control of the opened profile. @param {HTMLElement} node */
  function focusFirst(node) {
    node.querySelector('button')?.focus({ preventScroll: true });
  }

  /** @param {KeyboardEvent} event */
  function keydown(event) {
    if (event.key !== CLOSE_KEY || event.defaultPrevented) return;
    event.preventDefault();
    onback();
  }
</script>

<svelte:window onkeydown={keydown} />

<div use:focusFirst class="grid h-full min-h-0 w-full grid-cols-1 grid-rows-[minmax(0,1fr)_auto] bg-app rail:grid-cols-[minmax(0,1fr)_minmax(15rem,20rem)] xl:grid-cols-[minmax(0,1fr)_24rem] rail:grid-rows-1 tv:grid-cols-[minmax(0,1fr)_36rem] tallscreen:grid-cols-1 tallscreen:grid-rows-[minmax(0,1fr)_auto]">
  <div class="min-h-0 min-w-0">
    <Profile {client} userId={person.id} {onback} />
  </div>

  <details open={startsOpen} class="group flex min-h-0 min-w-0 flex-col border-t border-line bg-card rail:border-l rail:border-t-0 tallscreen:border-l-0 tallscreen:border-t">
    <summary class="flex min-h-11 cursor-pointer items-center justify-between gap-2 px-3 py-2 text-sm font-bold text-ink transition-colors duration-200 hover:bg-card-hover sm:px-4 tv:min-h-20 tv:px-8 tv:text-3xl">
      <span class="min-w-0 truncate">{title}</span>
      <span class="shrink-0 text-[11px] font-semibold tabular-nums text-ink-faint tv:text-xl">{Object.keys(view.fields).length}</span>
    </summary>
    <div class="max-h-[38vh] short:max-h-[28vh] overflow-y-auto touch-pan-y border-t border-line px-3 py-3 sm:px-4 rail:max-h-[calc(100dvh-12rem)] tv:max-h-[calc(100dvh-18rem)] tallscreen:max-h-[38vh] tv:px-8 tv:py-6">
      <p class="mb-3 flex items-start gap-1.5 text-[11px] leading-snug text-demo tv:text-lg">
        <FlaskConical class="mt-px size-3.5 shrink-0 tv:size-6" aria-hidden="true" />{TEXT.person.sharedHint.replace('{name}', person.name)}
      </p>
      <CompatPublic {view} empty={TEXT.person.sharedEmpty.replace('{name}', person.name)} />
    </div>
  </details>
</div>
