/** Which browser permissions the desktop window grants. No Electron here, so tests run it in Node.
 *
 *  Everything is refused except the permissions listed, and those only to the viewer's own page
 *  (`asobo-viewer://app/...`). The one granted is `pointerLock`: fly mode captures the mouse pointer to look around. */
import { APP_HOST, SCHEME } from "./files.ts";

const GRANTED: ReadonlySet<string> = new Set(["pointerLock"]);

/** `url` is the page asking, or its origin (`asobo-viewer://app`); anything that does not parse as the app's own page is refused. */
export function permissionAllowed(permission: string, url: string | null | undefined): boolean {
  if (!url || !GRANTED.has(permission)) return false;
  try {
    const page = new URL(url);
    return page.protocol === `${SCHEME}:` && page.host === APP_HOST && !page.username && !page.password;
  } catch {
    return false; // "null" (an opaque origin) and anything else that is not a URL
  }
}
