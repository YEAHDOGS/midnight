<script>
  // A centred message with actions: nobody to browse, nobody online, or a failed connection.

  /** @type {{ icon: import('svelte').Component<any>, title: string, body: string, alert?: boolean, children?: import('svelte').Snippet }} */
  let { icon: Icon, title, body, alert = false, children } = $props();
</script>

<div role={alert ? 'alert' : 'status'} class="flex max-h-full w-full max-w-md flex-col items-center gap-3 overflow-y-auto border border-line bg-card p-5 text-center touch-pan-y short:gap-2 short:p-3 tv:max-w-2xl tv:gap-5 tv:p-10">
  <Icon class="size-8 shrink-0 text-neon-red short:size-5 tv:size-14" aria-hidden="true" />
  <h2 class="font-display text-fluid-title leading-tight text-ink">{title}</h2>
  <p class="text-sm leading-relaxed text-ink-muted short:text-xs tv:text-xl">{body}</p>
  {#if children}
    <div class="flex flex-wrap items-center justify-center gap-2 pt-1">{@render children()}</div>
  {/if}
</div>
