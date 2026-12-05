/** The file lists of the Windows installer (viewer/installer/installer.nsi), made from the packaged program folder.
 *  The installer copies exactly these files, and its uninstaller deletes exactly these and the folders they made,
 *  never a whole folder: the program may be installed into a folder that holds other things, and the extracted
 *  levels (levelData, beside the program) stay unless the person removing it asks for them to go.
 *  No Electron here, so the tests run it in Node. */

/** Escapes a string for an NSIS quoted argument: `$` starts a variable and `"` would end the string. */
export function nsisString(text: string): string {
  if (/[\r\n]/.test(text)) throw new Error(`a line break cannot be in an installer path: ${JSON.stringify(text)}`);
  return text.replace(/\$/g, "$$$$").replace(/"/g, '$\\"');
}

/** `files` are the program's files relative to its folder, with `/` between folders; `programDir` is that folder
 *  on this machine (Windows path). Returns the NSIS lines of the install section and of the uninstall section. */
export function installerLists(files: readonly string[], programDir: string): { install: string[]; uninstall: string[] } {
  const sorted = [...files].sort((a, b) => a.localeCompare(b));
  const install: string[] = [];
  const uninstall: string[] = [];
  const folders = new Set<string>();
  let current: string | null = null;
  for (const file of sorted) {
    if (file === "" || file.startsWith("/") || file.split("/").some((part) => part === "" || part === "." || part === "..")) {
      throw new Error(`not a relative file path: ${JSON.stringify(file)}`);
    }
    const slash = file.lastIndexOf("/");
    const folder = slash < 0 ? "" : file.slice(0, slash);
    const parts = folder === "" ? [] : folder.split("/");
    for (let depth = 1; depth <= parts.length; depth++) folders.add(parts.slice(0, depth).join("/"));
    const inside = folder === "" ? "$INSTDIR" : `$INSTDIR\\${nsisString(folder.replace(/\//g, "\\"))}`;
    if (folder !== current) {
      install.push(`SetOutPath "${inside}"`);
      current = folder;
    }
    install.push(`File "${nsisString(programDir.replace(/[\\/]+$/, ""))}\\${nsisString(file.replace(/\//g, "\\"))}"`);
    uninstall.push(`Delete "$INSTDIR\\${nsisString(file.replace(/\//g, "\\"))}"`);
  }
  // Deepest folders first; RMDir without /r removes a folder only when it is empty.
  const byDepth = [...folders].sort((a, b) => b.split("/").length - a.split("/").length || b.localeCompare(a));
  for (const folder of byDepth) uninstall.push(`RMDir "$INSTDIR\\${nsisString(folder.replace(/\//g, "\\"))}"`);
  install.push(`SetOutPath "$INSTDIR"`);
  return { install, uninstall };
}

/** NSIS's VIProductVersion needs four numbers: "1.0" becomes "1.0.0.0". */
export function fourPartVersion(version: string): string {
  const parts = version.split(".");
  if (parts.length > 4 || !parts.every((part) => /^\d+$/.test(part))) {
    throw new Error(`the installer needs a numeric version such as 1.0, not ${JSON.stringify(version)}`);
  }
  while (parts.length < 4) parts.push("0");
  return parts.join(".");
}
