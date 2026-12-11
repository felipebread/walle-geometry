/** Rules for the viewer's own keyboard shortcuts (fly mode, hide interface). No DOM here, so they run in tests.
 *
 *  Three questions: which keys may be chosen as a shortcut at all, whether a key press belongs to a text field
 *  (and so is not a shortcut), and whether a modifier makes it some other command (Ctrl+F is not "F"). */
import { isMoveKey } from "./flyCamera.ts";

/** Keys the page needs for ordinary use: moving focus, activating buttons, scrolling the panel, the browser's
 *  and the window's own function keys, the menu bar (Alt, F10) and Help (F1). A shortcut on one of these would
 *  take it away everywhere. */
const NEEDED_BY_THE_PAGE: ReadonlySet<string> = new Set([
  "Tab", "Enter", "NumpadEnter", "Space", "Backspace", "Delete",
  "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown",
  "F1", "F5", "F10", "F11", "F12", "ContextMenu", "MetaLeft", "MetaRight", "AltLeft", "AltRight",
]);

/** Why a key cannot be chosen: "flying" (the fly keys and Escape), "page" (see above), or null when it can. */
export function reservedReason(code: string): "flying" | "page" | null {
  if (isMoveKey(code) || code === "Escape") return "flying";
  return NEEDED_BY_THE_PAGE.has(code) ? "page" : null;
}

export function isReservedKey(code: string): boolean {
  return reservedReason(code) !== null;
}

export type KeyChoice = { ok: true } | { ok: false; why: "unknown" | "flying" | "page" | "other" };

/** May `code` become a shortcut, given the other shortcut's key? */
export function checkKeyChoice(code: string, otherCode: string): KeyChoice {
  if (!code || code === "Unidentified") return { ok: false, why: "unknown" };
  const reserved = reservedReason(code);
  if (reserved) return { ok: false, why: reserved };
  if (code === otherCode) return { ok: false, why: "other" };
  return { ok: true };
}

/** The two keys to use from what was saved: a saved key that is not allowed now (an older version let any key be
 *  chosen, and settings can be edited by hand) or that clashes with the other falls back to its default. */
export function resolveKeys(
  saved: { fly?: unknown; hide?: unknown }, defaults: { fly: string; hide: string },
): { fly: string; hide: string } {
  const usable = (code: unknown, other: string): code is string =>
    typeof code === "string" && checkKeyChoice(code, other).ok;
  const fly = usable(saved.fly, "") ? saved.fly : defaults.fly;
  const hide = usable(saved.hide, fly) ? saved.hide : defaults.hide;
  return hide === fly ? { ...defaults } : { fly, hide };
}

/** True for a key press that opens the window's menu bar (desktop/menu.ts): Alt alone, Alt with another key
 *  (Alt+H opens Help) and F10. Alt+F4 still closes the window. Fly mode holds these back, because the menu bar takes
 *  the keyboard focus, and losing the focus ends the mouse capture and with it fly mode. */
export function opensWindowMenu(event: { code: string; altKey: boolean }): boolean {
  if (event.code === "AltLeft" || event.code === "AltRight" || event.code === "F10") return true;
  return event.altKey && event.code !== "F4";
}

/** Input types that take typed text. A checkbox, slider, button or file chooser does not, so the shortcuts still work there. */
const TEXT_TYPES: ReadonlySet<string> = new Set([
  "", "text", "search", "url", "tel", "email", "password", "number", "date", "datetime-local", "month", "time", "week",
]);

/** True when a key press goes to a place where letters are typed (a text field, a text area, editable content).
 *  A focused list (`<select>`) is not one: its type-ahead would otherwise turn F into "load the level starting
 *  with F", and the shortcut is claimed first instead. */
export function isTextEntry(target: { tagName?: string; type?: string; isContentEditable?: boolean } | null): boolean {
  if (!target) return false;
  if (target.isContentEditable) return true;
  if (target.tagName === "TEXTAREA") return true;
  return target.tagName === "INPUT" && TEXT_TYPES.has((target.type ?? "").toLowerCase());
}

/** True when Ctrl, Alt or Meta is held that is not the pressed key itself (a shortcut on a modifier key
 *  must still work), so Ctrl+F or Alt+F is left to whoever handles it. Shift does not count: Right Shift is the
 *  default hide key, and Shift+F is still the fly key. */
export function commandModifierHeld(event: { code: string; ctrlKey: boolean; altKey: boolean; metaKey: boolean }): boolean {
  return (event.ctrlKey && !event.code.startsWith("Control")) ||
    (event.altKey && !event.code.startsWith("Alt")) ||
    (event.metaKey && !event.code.startsWith("Meta"));
}
