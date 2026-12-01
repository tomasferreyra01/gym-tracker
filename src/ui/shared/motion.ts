/** Easing curves shared with styles.css (--ease-out and --spring). */
export const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)';
export const SPRING = 'cubic-bezier(0.34, 1.36, 0.64, 1)';

export const reducedMotion = () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Plays a one-off animation on an element (Web Animations API). Unlike a CSS animation it does not
 * replay when a hidden tab is shown again. Does nothing when the user asked for reduced motion.
 */
export function animateOnce(el: Element | null | undefined, keyframes: Keyframe[], options: KeyframeAnimationOptions): void {
  if (!el || typeof el.animate !== 'function' || reducedMotion()) return;
  el.animate(keyframes, options);
}

/** Current value of a design token (CSS custom property) as seen by `el`. */
export function token(el: Element, name: string): string {
  return getComputedStyle(el).getPropertyValue(name).trim();
}
