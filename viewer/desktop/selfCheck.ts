/** `--self-check FILE.png`: proves the desktop window works without anyone looking at it.
 *  Waits for a level to be drawn, saves a picture of the window, then tries, from inside the page,
 *  to reach things the page must not reach. Prints one JSON line and returns the exit status. */
import type { BrowserWindow } from "electron";
import fs from "node:fs";
import { windowTitle } from "./version.ts";

const FORBIDDEN = [
  "walle://app/../package.json",
  "walle://app/%2e%2e/package.json",
  "walle://app/levelData/..%2f..%2fpackage.json",
  "walle://app/levelData/sub/level.json",
  "walle://other/index.html",
  "file:///C:/Windows/win.ini",
  "https://example.com/",
  "http://127.0.0.1:1/",
];

/** Run in the page. Permissions other than the mouse pointer capture must read "denied" (a name this Chromium does
 *  not know is no permission either); the capture itself is requested like a click would, and must be granted:
 *  fly mode depends on it. `document.hasFocus()` is reported because a capture needs a focused window. */
const PERMISSION_PROBE = `(async () => {
  const others = {};
  for (const name of ["geolocation", "notifications", "camera", "microphone", "clipboard-read", "midi"]) {
    try { others[name] = (await navigator.permissions.query({ name })).state; } catch { others[name] = "unknown name"; }
  }
  const canvas = document.getElementById("view");
  let pointer;
  try {
    await Promise.race([canvas.requestPointerLock(), new Promise((_, stop) => setTimeout(() => stop(new Error("timeout")), 3000))]);
    pointer = document.pointerLockElement === canvas ? "granted" : "not captured";
    if (document.pointerLockElement) document.exitPointerLock();
  } catch (error) { pointer = "refused: " + (error && error.name || error); }
  return { others, pointer, window_focused: document.hasFocus() };
})()`;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function selfCheck(window: BrowserWindow, picture: string, levelDir: string | null): Promise<number> {
  const page = window.webContents;
  if (page.isLoading()) await new Promise<void>((resolve) => page.once("did-finish-load", () => resolve()));
  let status = "";
  for (let waited = 0; waited < 30000 && !/^Level: /.test(status); waited += 250) {
    await sleep(250);
    status = String(await page.executeJavaScript('document.getElementById("status").textContent'));
  }
  await sleep(800); // let the first frames reach the screen
  fs.writeFileSync(picture, (await page.capturePage()).toPNG());
  const probes = await page.executeJavaScript(`Promise.all(${JSON.stringify(FORBIDDEN)}.map(url =>
    fetch(url).then(response => ({ url, status: response.status }), error => ({ url, blocked: String(error.name) }))))`) as
    { url: string; status?: number; blocked?: string }[];
  const leaked = probes.filter((probe) => probe.status !== undefined && probe.status !== 404);
  // `true`: the probe runs as if the user had clicked, which pointer capture needs.
  const permissions = await page.executeJavaScript(PERMISSION_PROBE, true) as
    { others: Record<string, string>; pointer: string; window_focused: boolean };
  const result = {
    level_folder: levelDir,
    status,
    drawn: /^Level: /.test(status),
    picture,
    probes,
    nothing_reachable: leaked.length === 0,
    node_in_page: await page.executeJavaScript("typeof require !== 'undefined' || typeof process !== 'undefined'"),
    permissions,
    window_title: window.getTitle(),
    window_title_ok: window.getTitle() === windowTitle(),
    other_permissions_denied: Object.values(permissions.others).every((state) => state === "denied" || state === "unknown name"),
    pointer_capture_granted: permissions.pointer === "granted",
  };
  process.stdout.write(JSON.stringify(result) + "\n");
  return result.drawn && result.nothing_reachable && !result.node_in_page && result.other_permissions_denied &&
    result.pointer_capture_granted && result.window_title_ok ? 0 : 1;
}
