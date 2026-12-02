// Sideways list behavior for the discovery carousel: touch swipe is native scrolling; this adds the scroll wheel,
// mouse drag, arrow keys and a go() control, and reports which card sits at the centre.

const WHEEL_COOLDOWN_MS = 220;
const DRAG_THRESHOLD_PX = 6;
const DRAGGING_CLASS = 'is-dragging';
const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';
const FIRST = 'first';
const LAST = 'last';
/** @type {Record<string, number | string>} */
const KEY_STEPS = { ArrowLeft: -1, ArrowRight: 1, Home: FIRST, End: LAST };

/** @typedef {{ go: (index: number, instant?: boolean) => void }} CarouselControls */

/**
 * Svelte action for the scrolling track; its children are the cards.
 * @param {HTMLElement} node
 * @param {{ onindex: (index: number) => void, onready: (controls: CarouselControls) => void }} options
 */
export function carousel(node, options) {
  let current = -1;
  let frame = 0;
  let wheelAt = 0;
  /** @type {{ x: number, left: number, moved: boolean, id: number } | null} */
  let drag = null;

  const centerOf = (/** @type {HTMLElement} */ item) => item.offsetLeft + item.offsetWidth / 2;

  function nearest() {
    const center = node.scrollLeft + node.clientWidth / 2;
    let best = 0;
    let bestDistance = Infinity;
    for (let index = 0; index < node.children.length; index += 1) {
      const distance = Math.abs(centerOf(/** @type {HTMLElement} */ (node.children[index])) - center);
      if (distance >= bestDistance) continue;
      best = index;
      bestDistance = distance;
    }
    return best;
  }

  /**
   * @param {number} index
   * @param {boolean} [instant]
   */
  function go(index, instant = false) {
    const count = node.children.length;
    if (!count) return;
    const item = /** @type {HTMLElement} */ (node.children[Math.min(Math.max(index, 0), count - 1)]);
    const smooth = !instant && !matchMedia(REDUCED_MOTION).matches;
    node.scrollTo({ left: centerOf(item) - node.clientWidth / 2, behavior: smooth ? 'smooth' : 'auto' });
  }

  function report() {
    frame = 0;
    if (!node.children.length) return;
    const index = nearest();
    if (index === current) return;
    current = index;
    options.onindex(index);
  }

  function scroll() {
    if (!frame) frame = requestAnimationFrame(report);
  }

  /** @param {WheelEvent} event */
  function wheel(event) {
    // Sideways wheels and trackpads already scroll the track natively
    if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
    event.preventDefault();
    if (event.timeStamp - wheelAt < WHEEL_COOLDOWN_MS) return;
    wheelAt = event.timeStamp;
    go(nearest() + Math.sign(event.deltaY));
  }

  /** @param {KeyboardEvent} event */
  function keydown(event) {
    const step = KEY_STEPS[event.key];
    if (step === undefined) return;
    event.preventDefault();
    if (step === FIRST) return go(0);
    if (step === LAST) return go(node.children.length - 1);
    go(nearest() + /** @type {number} */ (step));
  }

  /** @param {PointerEvent} event */
  function pointerdown(event) {
    if (event.pointerType !== 'mouse' || event.button !== 0) return;
    drag = { x: event.clientX, left: node.scrollLeft, moved: false, id: event.pointerId };
  }

  /** @param {PointerEvent} event */
  function pointermove(event) {
    if (!drag) return;
    const distance = event.clientX - drag.x;
    if (!drag.moved) {
      if (Math.abs(distance) < DRAG_THRESHOLD_PX) return;
      drag.moved = true;
      node.classList.add(DRAGGING_CLASS);
      node.setPointerCapture(drag.id);
    }
    node.scrollLeft = drag.left - distance;
  }

  /** @param {Event} event */
  function swallow(event) {
    event.stopPropagation();
    event.preventDefault();
  }

  function pointerup() {
    if (!drag) return;
    const moved = drag.moved;
    drag = null;
    if (!moved) return;
    const target = nearest();
    node.classList.remove(DRAGGING_CLASS);
    go(target);
    // The release of a drag must not also press the card under the pointer
    node.addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => node.removeEventListener('click', swallow, { capture: true }));
  }

  // Rotating the device or resizing the window keeps the same card centred
  const resized = new ResizeObserver(() => go(Math.max(current, 0), true));
  resized.observe(node);

  node.addEventListener('scroll', scroll, { passive: true });
  node.addEventListener('wheel', wheel, { passive: false });
  node.addEventListener('keydown', keydown);
  node.addEventListener('pointerdown', pointerdown);
  node.addEventListener('pointermove', pointermove);
  node.addEventListener('pointerup', pointerup);
  node.addEventListener('pointercancel', pointerup);
  options.onready({ go });

  return {
    /** @param {typeof options} next */
    update(next) {
      options = next;
    },
    destroy() {
      cancelAnimationFrame(frame);
      resized.disconnect();
      node.removeEventListener('scroll', scroll);
      node.removeEventListener('wheel', wheel);
      node.removeEventListener('keydown', keydown);
      node.removeEventListener('pointerdown', pointerdown);
      node.removeEventListener('pointermove', pointermove);
      node.removeEventListener('pointerup', pointerup);
      node.removeEventListener('pointercancel', pointerup);
    },
  };
}
