/** The Display settings: the interface size and the performance mode. No DOM here, so they run in tests.
 *
 *  The interface size scales the panel, legend, details, hints and dialogs (CSS zoom on those boxes, see
 *  style.css); the 3D view is never zoomed. Performance mode draws the 3D view with fewer pixels. */

/** The interface sizes on offer, in percent. */
export const UI_SIZES: readonly number[] = [50, 75, 90, 100, 110, 125, 150, 175, 200];
export const DEFAULT_UI_SIZE = 100;

/** The size to use from a saved value: one of the choices, else 100 % (settings can be edited by hand). */
export function resolveUiSize(saved: unknown): number {
  return typeof saved === "number" && UI_SIZES.includes(saved) ? saved : DEFAULT_UI_SIZE;
}

/** The next larger (+1) or smaller (-1) size; the ends stay where they are. A size that is not a choice counts as 100 %. */
export function stepUiSize(current: number, direction: 1 | -1): number {
  const at = UI_SIZES.indexOf(resolveUiSize(current));
  return UI_SIZES[Math.min(UI_SIZES.length - 1, Math.max(0, at + direction))];
}

/** The CSS zoom factor of a size in percent. */
export function uiScaleOf(size: number): number {
  return resolveUiSize(size) / 100;
}

/** Which size command a key press is, if any: Ctrl+Plus (also Ctrl+=, which is the same key without Shift, and the
 *  numeric keypad's), Ctrl+Minus and Ctrl+0, as in a browser. Alt and Meta make it some other command. */
export function sizeCommand(event: {
  code: string; key: string; ctrlKey: boolean; altKey: boolean; metaKey: boolean;
}): "larger" | "smaller" | "reset" | null {
  if (!event.ctrlKey || event.altKey || event.metaKey) return null;
  if (["Equal", "NumpadAdd"].includes(event.code) || ["+", "="].includes(event.key)) return "larger";
  if (["Minus", "NumpadSubtract"].includes(event.code) || ["-", "_"].includes(event.key)) return "smaller";
  if (["Digit0", "Numpad0"].includes(event.code) || event.key === "0") return "reset";
  return null;
}

/** Performance mode draws the 3D view with this fraction of the width and height. */
export const PERFORMANCE_SCALE = 0.5;

export function renderScaleOf(performance: boolean): number {
  return performance ? PERFORMANCE_SCALE : 1;
}

/** The renderer's pixel ratio: the screen's (at most 2, as before), times the render scale. */
export function pixelRatioFor(devicePixelRatio: number, renderScale: number): number {
  const screen = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  return Math.min(screen, 2) * renderScale;
}
