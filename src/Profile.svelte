<script>
  // Full profile screen. Shows the signed-in person's own profile for editing, or someone else's
  // read-only when `userId` is given. Fills its parent; only its body scrolls.
  //   <Profile client={createProfileClient({ mode: 'demo' })} onback={close} />
  // Contract for hosts: api/profile/CONTRACT.md.
  import { fade } from 'svelte/transition';
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import Check from '@lucide/svelte/icons/check';
  import Plus from '@lucide/svelte/icons/plus';
  import X from '@lucide/svelte/icons/x';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import {
    AUDIO_MAX_MS, BIO_MAX_LENGTH, INTEREST_MAX_LENGTH, KIND_AUDIO, KIND_PHOTO, KIND_VIDEO, MAX_INTERESTS, NAME_MAX_LENGTH, SLOT_COUNTS, VIDEO_MAX_MS,
  } from './profile/shared/limits.js';
  import { ERROR } from './profile/shared/errors.js';
  import { MODE_DEMO, toSlots } from './profile/client.js';
  import { fill } from './profile/format.js';
  import { BUTTON_CLASS, ERROR_CLASS, FIELD_CLASS, HINT_CLASS, ICON_CLASS, LABEL_CLASS, PRIMARY_BUTTON_CLASS } from './profile/ui.js';
  import MediaSlot from './profile/MediaSlot.svelte';
  import AudioSlot from './profile/AudioSlot.svelte';
  import TEXT from './profile/strings.json';

  const STATUS = { LOADING: 'loading', READY: 'ready', MISSING: 'missing', FAILED: 'failed' };
  const MS_PER_SECOND = 1000;
  const FADE_MS = 200;
  const SAVED_NOTICE_MS = 2500;
  const ADD_KEYS = ['Enter', ','];
  const PANEL_CLASS = 'flex min-w-0 flex-col gap-3 border-b border-line p-3 sm:p-4 rail:border-r tv:gap-6 tv:p-8';
  const PANEL_TITLE_CLASS = 'font-display text-lg leading-none text-ink tv:text-3xl';
  const CHIP_CLASS = 'inline-flex items-center gap-1 border border-line bg-card py-1 pl-2.5 text-xs text-ink tv:py-2 tv:pl-4 tv:text-lg';

  /**
   * @type {{
   *   client: import('./profile/client.js').ProfileClient,
   *   userId?: string|null,
   *   onback?: (() => void)|null,
   *   onchange?: ((profile: import('./profile/client.js').ProfileView) => void)|null,
   * }}
   * client: from createProfileClient(). userId: whose profile to show; omit for the signed-in person's own.
   * onback: shows a back button when given. onchange: called after every saved change to the own profile.
   */
  let { client, userId = null, onback = null, onchange = null } = $props();

  let status = $state(STATUS.LOADING);
  /** @type {import('./profile/client.js').ProfileView|null} */
  let profile = $state(null);
  let name = $state('');
  let bio = $state('');
  /** @type {string[]} */
  let interests = $state([]);
  let interestDraft = $state('');
  let saving = $state(false);
  let saveError = $state('');
  let savedNotice = $state(false);
  let savedTimer = 0;
  const fieldId = $props.id();

  const editable = $derived(profile?.isOwner ?? false);
  const media = $derived(profile?.media ?? []);
  const photos = $derived(toSlots(media, KIND_PHOTO));
  const videos = $derived(toSlots(media, KIND_VIDEO));
  const answers = $derived(toSlots(media, KIND_AUDIO));
  const isDirty = $derived(profile !== null && (name !== profile.name || bio !== profile.bio || interests.join('\n') !== profile.interests.join('\n')));
  const canSave = $derived(editable && isDirty && !saving && name.trim() !== '');
  const saveStatus = $derived(saving ? TEXT.saving : isDirty ? TEXT.unsaved : savedNotice ? TEXT.saved : '');

  /** @param {import('./profile/client.js').ProfileView} loaded */
  function adopt(loaded) {
    profile = loaded;
    name = loaded.name;
    bio = loaded.bio;
    interests = [...loaded.interests];
  }

  // Loads again whenever the host points the screen at another person or another client
  $effect(() => {
    const source = client;
    const target = userId ?? undefined;
    let isCurrent = true;
    status = STATUS.LOADING;
    profile = null;
    source.getProfile(target).then(
      (loaded) => {
        if (!isCurrent) return;
        adopt(loaded);
        status = STATUS.READY;
      },
      (failure) => {
        if (isCurrent) status = failure.code === ERROR.NOT_FOUND ? STATUS.MISSING : STATUS.FAILED;
      },
    );
    return () => {
      isCurrent = false;
      clearTimeout(savedTimer);
    };
  });

  async function retry() {
    status = STATUS.LOADING;
    try {
      adopt(await client.getProfile(userId ?? undefined));
      status = STATUS.READY;
    } catch (failure) {
      status = /** @type {import('./profile/client.js').ProfileError} */ (failure).code === ERROR.NOT_FOUND ? STATUS.MISSING : STATUS.FAILED;
    }
  }

  /** @param {SubmitEvent} event */
  async function save(event) {
    event.preventDefault();
    if (!canSave || !profile) return;
    saving = true;
    saveError = '';
    try {
      const saved = await client.saveProfile({ name, bio, interests, version: profile.version ?? 1 });
      // Slots keep their own state: an upload that finished meanwhile must not be undone by this answer
      adopt({ ...saved, media: profile.media });
      savedNotice = true;
      clearTimeout(savedTimer);
      savedTimer = setTimeout(() => (savedNotice = false), SAVED_NOTICE_MS);
      onchange?.(profile);
    } catch (failure) {
      const { code, message, details } = /** @type {import('./profile/client.js').ProfileError} */ (failure);
      const current = /** @type {import('./profile/client.js').ProfileView|undefined} */ (details?.profile);
      // Saved from another device meanwhile: keep what was typed here, and let the next save build on theirs
      if (code === ERROR.VERSION_CONFLICT && current) profile = { ...current, media: profile.media };
      saveError = code === ERROR.VERSION_CONFLICT ? TEXT.conflict : message;
    } finally {
      saving = false;
    }
  }

  /** @param {'photo'|'video'|'audio'} kind @param {number} slot @param {import('./profile/client.js').Media|null} stored */
  function setMedia(kind, slot, stored) {
    if (!profile) return;
    const others = profile.media.filter((item) => item.kind !== kind || item.slot !== slot);
    profile = { ...profile, media: stored ? [...others, stored] : others };
    onchange?.(profile);
  }

  function addInterest() {
    const interest = interestDraft.replace(/[,\s]+/g, ' ').trim().slice(0, INTEREST_MAX_LENGTH);
    interestDraft = '';
    if (!interest || interests.length >= MAX_INTERESTS) return;
    if (interests.some((item) => item.toLowerCase() === interest.toLowerCase())) return;
    interests = [...interests, interest];
  }

  /** @param {KeyboardEvent} event */
  function interestKeydown(event) {
    if (!ADD_KEYS.includes(event.key)) return;
    event.preventDefault();
    addInterest();
  }
</script>

{#snippet panelHeading(/** @type {string} */ title, /** @type {string} */ hint, /** @type {number} */ used, /** @type {number} */ max)}
  <div class="flex flex-col gap-1">
    <div class="flex items-baseline justify-between gap-3">
      <h3 class={PANEL_TITLE_CLASS}>{title}</h3>
      <span class="text-[11px] tabular-nums text-ink-faint tv:text-lg">{fill(TEXT.slotCount, { used, max })}</span>
    </div>
    {#if editable}
      <p class={HINT_CLASS}>{hint}</p>
    {/if}
  </div>
{/snippet}

<section class="flex h-full min-h-0 w-full flex-col bg-app text-ink" aria-label={editable ? TEXT.titleOwn : TEXT.titleOther}>
  <header class="flex min-h-12 shrink-0 items-center gap-3 border-b border-line px-3 py-1.5 sm:px-4 short:min-h-10 tv:min-h-20 tv:px-8">
    {#if onback}
      <button type="button" onclick={onback} class="-ml-2 flex size-11 items-center justify-center text-ink-muted transition-[transform,color] duration-200 ease-spring hover:text-ink active:scale-90 tv:size-16" aria-label={TEXT.back}>
        <ArrowLeft class="size-5 tv:size-9" aria-hidden="true" />
      </button>
    {/if}
    <h2 class="shrink-0 truncate font-display text-xl leading-none tv:text-4xl">
      {editable || !profile ? TEXT.titleOwn : profile.name || TEXT.titleOther}
    </h2>
    {#if client.mode === MODE_DEMO}
      <span class="ml-auto min-w-0 truncate border border-demo/40 bg-demo-soft px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-demo tv:text-base">{TEXT.demoBadge}</span>
    {/if}
  </header>

  {#if status === STATUS.LOADING}
    <p class="flex flex-1 items-center justify-center gap-2 text-sm text-ink-muted tv:text-2xl" role="status">
      <LoaderCircle class="size-5 animate-spin motion-reduce:animate-none" aria-hidden="true" />{TEXT.loading}
    </p>
  {:else if status !== STATUS.READY || !profile}
    <div class="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center" role="alert">
      <p class="text-sm text-ink-muted tv:text-2xl">{status === STATUS.MISSING ? TEXT.notFound : TEXT.loadFailed}</p>
      {#if status === STATUS.FAILED}
        <button type="button" onclick={retry} class={BUTTON_CLASS}>{TEXT.retry}</button>
      {/if}
    </div>
  {:else}
    <div class="min-h-0 flex-1 touch-pan-y overflow-y-auto overflow-x-hidden overscroll-contain" in:fade={{ duration: FADE_MS }}>
      <div class="profile-grid mx-auto w-full max-w-7xl rail:border-l rail:border-line tv:max-w-none ultrawide:max-w-none">
        <!-- About -->
        {#if editable}
          <form id="{fieldId}-about" onsubmit={save} class={PANEL_CLASS} novalidate>
            <h3 class={PANEL_TITLE_CLASS}>{TEXT.about}</h3>
            <div class="flex flex-col gap-1.5">
              <label for="{fieldId}-name" class={LABEL_CLASS}>{TEXT.name}</label>
              <input id="{fieldId}-name" bind:value={name} maxlength={NAME_MAX_LENGTH} required autocomplete="nickname" enterkeyhint="done"
                placeholder={TEXT.namePlaceholder} class={FIELD_CLASS} />
            </div>
            <div class="flex flex-col gap-1.5">
              <div class="flex items-baseline justify-between">
                <label for="{fieldId}-bio" class={LABEL_CLASS}>{TEXT.bio}</label>
                <span class="text-[11px] tabular-nums text-ink-faint tv:text-base" aria-hidden="true">{bio.length}/{BIO_MAX_LENGTH}</span>
              </div>
              <textarea id="{fieldId}-bio" bind:value={bio} maxlength={BIO_MAX_LENGTH} rows="5" placeholder={TEXT.bioPlaceholder}
                class="{FIELD_CLASS} resize-none leading-relaxed"></textarea>
            </div>
            <div class="flex flex-col gap-1.5">
              <div class="flex items-baseline justify-between gap-3">
                <label for="{fieldId}-interest" class={LABEL_CLASS}>{TEXT.interests}</label>
                <span class={HINT_CLASS}>{fill(TEXT.interestsHint, { max: MAX_INTERESTS })}</span>
              </div>
              {#if interests.length > 0}
                <ul class="flex flex-wrap gap-1.5">
                  {#each interests as interest (interest)}
                    <li class={CHIP_CLASS} transition:fade={{ duration: FADE_MS }}>
                      {interest}
                      <button type="button" onclick={() => (interests = interests.filter((item) => item !== interest))}
                        class="flex size-8 items-center justify-center text-ink-faint transition-[transform,color] duration-200 ease-spring hover:text-neon-red active:scale-90 tv:size-12"
                        aria-label={fill(TEXT.removeInterest, { name: interest })}>
                        <X class="size-3.5 tv:size-6" aria-hidden="true" />
                      </button>
                    </li>
                  {/each}
                </ul>
              {/if}
              <div class="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
                <input id="{fieldId}-interest" bind:value={interestDraft} onkeydown={interestKeydown} maxlength={INTEREST_MAX_LENGTH}
                  disabled={interests.length >= MAX_INTERESTS} enterkeyhint="enter" autocapitalize="words"
                  placeholder={interests.length >= MAX_INTERESTS ? TEXT.interestsFull : TEXT.interestPlaceholder} class="{FIELD_CLASS} disabled:opacity-60" />
                <button type="button" onclick={addInterest} disabled={!interestDraft.trim() || interests.length >= MAX_INTERESTS} class={BUTTON_CLASS}>
                  <Plus class={ICON_CLASS} aria-hidden="true" />{TEXT.addInterest}
                </button>
              </div>
            </div>
            {#if saveError}
              <p class={ERROR_CLASS} role="alert">{saveError}</p>
            {/if}
          </form>
        {:else}
          <div class={PANEL_CLASS}>
            <h3 class="font-display text-fluid-title leading-tight text-ink">{profile.name}</h3>
            <p class="whitespace-pre-line text-sm leading-relaxed {profile.bio ? 'text-ink' : 'text-ink-faint'} tv:text-2xl">{profile.bio || TEXT.noBio}</p>
            {#if profile.interests.length > 0}
              <ul class="flex flex-wrap gap-1.5" aria-label={TEXT.interests}>
                {#each profile.interests as interest (interest)}
                  <li class="{CHIP_CLASS} pr-2.5 tv:pr-4">{interest}</li>
                {/each}
              </ul>
            {/if}
            {#if media.length === 0}
              <p class={HINT_CLASS}>{TEXT.emptyOther}</p>
            {/if}
          </div>
        {/if}

        <!-- Photos -->
        {#if editable || photos.some(Boolean)}
          <div class={PANEL_CLASS}>
            {@render panelHeading(TEXT.photos, fill(TEXT.photosHint, { max: SLOT_COUNTS[KIND_PHOTO] }), photos.filter(Boolean).length, SLOT_COUNTS[KIND_PHOTO])}
            <div class="grid grid-cols-3 gap-2 tv:gap-4">
              {#each photos as photo, slot (slot)}
                {#if editable || photo}
                  <MediaSlot kind={KIND_PHOTO} {slot} media={photo} {client} {editable} ownerName={profile.name} onchange={(stored) => setMedia(KIND_PHOTO, slot, stored)} />
                {/if}
              {/each}
            </div>
          </div>
        {/if}

        <!-- Videos and voice share a column until the screen is wide enough to give each its own -->
        <div class="profile-pair">
          {#if editable || videos.some(Boolean)}
            <div class={PANEL_CLASS}>
              {@render panelHeading(TEXT.videos, fill(TEXT.videosHint, { max: SLOT_COUNTS[KIND_VIDEO], seconds: VIDEO_MAX_MS / MS_PER_SECOND }), videos.filter(Boolean).length, SLOT_COUNTS[KIND_VIDEO])}
              <div class="grid grid-cols-2 gap-2 tv:gap-4">
                {#each videos as video, slot (slot)}
                  {#if editable || video}
                    <MediaSlot kind={KIND_VIDEO} {slot} media={video} {client} {editable} ownerName={profile.name} onchange={(stored) => setMedia(KIND_VIDEO, slot, stored)} />
                  {/if}
                {/each}
              </div>
            </div>
          {/if}
          {#if editable || answers.some(Boolean)}
            <div class={PANEL_CLASS}>
              {@render panelHeading(TEXT.voice, fill(TEXT.voiceHint, { seconds: AUDIO_MAX_MS / MS_PER_SECOND }), answers.filter(Boolean).length, SLOT_COUNTS[KIND_AUDIO])}
              <div class="grid grid-cols-1 gap-2 tv:gap-4">
                {#each answers as answer, slot (slot)}
                  {#if editable || answer}
                    <AudioSlot {slot} media={answer} {client} {editable} takenPromptId={answers.find((other, index) => other && index !== slot)?.promptId ?? null}
                      onchange={(stored) => setMedia(KIND_AUDIO, slot, stored)} />
                  {/if}
                {/each}
              </div>
            </div>
          {/if}
        </div>
      </div>
    </div>

    {#if editable}
      <!-- Always on screen and within thumb reach; its height is reserved so saving never moves the page -->
      <footer class="flex min-h-14 shrink-0 items-center justify-between gap-3 border-t border-line px-3 py-1.5 sm:px-4 short:min-h-12 tv:min-h-24 tv:px-8">
        <p class="min-w-0 truncate text-xs {isDirty && !saving ? 'text-ink' : 'text-ink-muted'} tv:text-xl" role="status">{saveStatus}</p>
        <button type="submit" form="{fieldId}-about" disabled={!canSave} class="{PRIMARY_BUTTON_CLASS} min-w-28 tv:min-w-48">
          {#if saving}
            <LoaderCircle class="{ICON_CLASS} animate-spin motion-reduce:animate-none" aria-hidden="true" />
          {:else}
            <Check class={ICON_CLASS} aria-hidden="true" />
          {/if}
          {TEXT.save}
        </button>
      </footer>
    {/if}
  {/if}
</section>

<style>
  /* Column counts per screen shape. Plain CSS because the shapes overlap (a wide desktop is also "rail"),
     so the order of these rules decides, which utility classes cannot guarantee. Queries mirror theme.css. */
  .profile-grid,
  .profile-pair {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
  }

  /* Tablets and phones on their side: About | Photos, then Videos | Voice underneath */
  @media (min-width: 768px), (min-width: 560px) and (max-height: 640px) {
    .profile-grid,
    .profile-pair {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    .profile-pair {
      grid-column: 1 / -1;
    }
  }

  /* Desktop landscape: About | Photos | Videos over Voice */
  @media (min-width: 1280px) and (orientation: landscape) {
    .profile-grid {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }

    .profile-pair {
      grid-column: auto;
      grid-template-columns: minmax(0, 1fr);
      align-content: start;
    }
  }

  /* Ultra-wide: every panel gets its own column */
  @media (min-aspect-ratio: 21/9) and (min-width: 1536px) {
    .profile-grid {
      grid-template-columns: repeat(4, minmax(0, 1fr));
    }

    .profile-pair {
      display: contents;
    }
  }
</style>
