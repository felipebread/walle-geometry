/** The viewer's version as shown to people, in the title of the app window (not in the page's own title).
 *  The one place to change it: the release number ("1.0" is the first public release, and so on). No Electron
 *  here, so tests run it in Node. */
export const VIEWER_VERSION = "1.2";
export const APP_NAME = "Asobo Pixar Level Viewer";

/** The window title: the name, a space, the version. */
export function windowTitle(version: string = VIEWER_VERSION): string {
  return `${APP_NAME} ${version}`;
}
