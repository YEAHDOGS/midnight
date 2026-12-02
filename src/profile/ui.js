// Class lists shared by the profile components, so buttons and labels match across panels.

const PRESS = 'transition-[transform,border-color,background-color,color,opacity] duration-200 ease-spring active:scale-95 motion-reduce:transition-none motion-reduce:active:scale-100';

/** Secondary action. 44px tall on touch screens. */
export const BUTTON_CLASS = `inline-flex min-h-11 items-center justify-center gap-2 border border-line bg-card px-3 py-2 text-xs font-semibold text-ink hover:border-line-strong hover:bg-card-hover disabled:pointer-events-none disabled:opacity-40 tv:min-h-16 tv:px-6 tv:text-xl ${PRESS}`;
/** The one primary action of a panel. */
export const PRIMARY_BUTTON_CLASS = `inline-flex min-h-11 items-center justify-center gap-2 border border-neon-red bg-neon-red px-4 py-2 text-xs font-bold text-accent-ink hover:bg-neon-red-hover disabled:pointer-events-none disabled:opacity-40 tv:min-h-16 tv:px-8 tv:text-xl ${PRESS}`;
/** Square icon-only action laid over media. */
export const ICON_BUTTON_CLASS = `inline-flex size-11 items-center justify-center border border-line bg-app/85 text-ink hover:border-line-strong hover:bg-card-hover disabled:pointer-events-none disabled:opacity-40 tv:size-16 ${PRESS}`;
/** Icon action armed for a destructive second tap. */
export const DANGER_CLASS = 'border-neon-red bg-neon-red-soft text-neon-red';
export const FIELD_CLASS = 'w-full border border-line bg-card px-3 py-2.5 text-base text-ink placeholder:text-ink-faint transition-colors duration-200 hover:border-line-strong focus-visible:border-line-strong sm:text-sm tv:px-5 tv:py-4 tv:text-xl';
export const LABEL_CLASS = 'text-[11px] font-semibold uppercase tracking-widest text-ink-muted tv:text-base';
export const HINT_CLASS = 'text-[11px] leading-snug text-ink-faint tv:text-base';
export const ERROR_CLASS = 'border border-neon-red/40 bg-neon-red-soft px-3 py-2 text-xs leading-snug text-ink tv:text-lg';
export const ICON_CLASS = 'size-4 shrink-0 tv:size-7';
/** How long a first tap on delete stays armed. */
export const CONFIRM_WINDOW_MS = 4000;
