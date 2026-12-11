/** Dialogs drawn over the page: the setup screen, the first-time notices and Help. While one is open, every other
 *  part of the page is inert (no clicks, no Tab stops), Tab and Shift+Tab go round the dialog's own controls, and
 *  closing it gives the focus back to where it was. Dialogs can lie over each other (Help over the setup screen):
 *  only the top one is usable. Kept free of the page so `npm test` can run it in Node. */

/** A part of the page that can be made inert (an element of `document.body`). */
export interface Blockable {
  inert: boolean;
}

/** Where the focus was when a dialog opened (an element, or nothing). */
export interface FocusTarget {
  focus(): void;
}

export class Dialogs<T extends Blockable> {
  private readonly open: { layer: T; returnTo: FocusTarget | null }[] = [];
  private readonly parts: () => Iterable<T>;

  /** `parts`: every part of the page, the dialogs among them; read again on each change. */
  constructor(parts: () => Iterable<T>) {
    this.parts = parts;
  }

  /** The usable dialog, or null when none is open. */
  get top(): T | null {
    return this.open.at(-1)?.layer ?? null;
  }

  isOpen(layer: T): boolean {
    return this.open.some((entry) => entry.layer === layer);
  }

  /** A dialog opens on top; `focused` is where the focus was. Opening one that is already open changes nothing. */
  show(layer: T, focused: FocusTarget | null): void {
    if (!this.isOpen(layer)) this.open.push({ layer, returnTo: focused });
    this.apply();
  }

  /** A dialog closes. Returns where the focus goes back to, when the closed dialog was the top one. A dialog closed
   *  from below another passes its return place to the one above it, whose own was most likely inside the closed one. */
  hide(layer: T): FocusTarget | null {
    const at = this.open.findIndex((entry) => entry.layer === layer);
    if (at < 0) return null;
    const [closed] = this.open.splice(at, 1);
    this.apply();
    if (at === this.open.length) return closed!.returnTo;
    this.open[at]!.returnTo = closed!.returnTo;
    return null;
  }

  private apply(): void {
    const top = this.top;
    for (const part of this.parts()) part.inert = top !== null && part !== top;
  }
}

/** Where Tab goes inside the top dialog, which has `count` controls in Tab order, `current` the focused one (-1 when
 *  the focus is on none of them). Returns the control to focus, or null when the page's own Tab order stays inside:
 *  only the steps past either end, and a focus that is elsewhere, are taken over. -1 with no control at all: the
 *  focus stays where it is. */
export function tabTarget(count: number, current: number, backwards: boolean): number | null {
  if (count === 0) return -1;
  if (current < 0 || current >= count) return backwards ? count - 1 : 0;
  if (!backwards && current === count - 1) return 0;
  if (backwards && current === 0) return count - 1;
  return null;
}
