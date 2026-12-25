/** `--self-check FILE.png`: proves the desktop window works without anyone looking at it.
 *  Waits for a level to be drawn, saves a picture of the window, then tries, from inside the page,
 *  to reach things the page must not reach. Also checks the menu bar (only the planned menus, hidden until Alt)
 *  that Help opens and closes and keeps Tab inside it, that the Display settings work (interface size keys, half-resolution
 *  drawing, a buffer that follows the screen's pixel ratio), and that Alt shows the bar but is held back in fly mode. Prints one JSON line and
 *  returns the exit status. */
import type { BrowserWindow, WebContents } from "electron";
import fs from "node:fs";
import { expectedMenu, HELP_SCRIPT, menuProblems, type MenuSummary } from "./menu.ts";
import { windowTitle } from "./version.ts";

const FORBIDDEN = [
  "asobo-viewer://app/../package.json",
  "asobo-viewer://app/%2e%2e/package.json",
  "asobo-viewer://app/levelData/..%2f..%2fpackage.json",
  "asobo-viewer://app/levelData/sub/level.json",
  "asobo-viewer://other/index.html",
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

/** Run in the page after the Help event: is the panel open with text, and does its close button close it? */
const HELP_PROBE = `(() => {
  const help = document.getElementById("help");
  const opened = !!help && !help.hidden;
  const text = document.getElementById("helpBody")?.textContent ?? "";
  document.getElementById("helpClose")?.click();
  return { opened, characters: text.length, closed: !!help && help.hidden };
})()`;

/** The page's stored settings (src/main.ts, SETTINGS_KEY). */
const PAGE_SETTINGS_KEY = "asobo-viewer";

/** Run in the page as if the user had pressed the fly key (the saved one, or the default F); a first-time notice is
 *  confirmed with its button. */
const FLY_START = `(() => {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(${JSON.stringify(PAGE_SETTINGS_KEY)}) || "{}"); } catch {}
  const code = typeof saved.flyKey === "string" ? saved.flyKey : "KeyF";
  window.dispatchEvent(new KeyboardEvent("keydown", { code, key: code }));
  if (!document.getElementById("notice").hidden) document.getElementById("noticeOk").click();
  return code;
})()`;
const FLYING = `!document.getElementById("flyBadge").hidden && document.pointerLockElement === document.getElementById("view")`;

async function press(page: WebContents, keyCode: string, modifiers: ("shift" | "control")[] = []): Promise<void> {
  page.sendInputEvent({ type: "keyDown", keyCode, modifiers });
  page.sendInputEvent({ type: "keyUp", keyCode, modifiers });
  await sleep(400);
}

const FOCUS_IN_HELP = `document.getElementById("help").contains(document.activeElement)`;

/** Help is a dialog: with real Tab and Shift+Tab presses the focus stays inside it, the panel behind it is inert, and
 *  Escape closes it and gives the focus back to the control that had it (the level list). */
async function helpFocusProbe(page: WebContents) {
  page.focus();
  const startFocused = await page.executeJavaScript(
    `(() => { const list = document.getElementById("level"); list.focus(); return document.activeElement === list; })()`) as boolean;
  await page.executeJavaScript(HELP_SCRIPT);
  await sleep(300);
  let tabStayed = true;
  for (const modifiers of [[], [], [], ["shift"], ["shift"], ["shift"]] as ("shift")[][]) {
    await press(page, "Tab", modifiers);
    tabStayed &&= await page.executeJavaScript(FOCUS_IN_HELP) as boolean;
  }
  const panelInert = await page.executeJavaScript(`document.getElementById("panel").inert`) as boolean;
  await press(page, "Escape");
  const after = await page.executeJavaScript(`({ closed: document.getElementById("help").hidden,
    back: document.activeElement === document.getElementById("level"), panel_usable: !document.getElementById("panel").inert })`) as
    { closed: boolean; back: boolean; panel_usable: boolean };
  return {
    level_list_focused: startFocused, tab_stays_in_help: tabStayed, panel_inert_under_help: panelInert,
    escape_closes: after.closed, focus_returned: after.back, panel_usable_after: after.panel_usable,
  };
}

const DISPLAY_STATE = `(() => {
  const canvas = document.getElementById("view");
  const panel = document.getElementById("panel").getBoundingClientRect();
  return { scale: getComputedStyle(document.documentElement).getPropertyValue("--ui-scale").trim(),
    buffer: canvas.width, client: canvas.clientWidth, ratio: window.devicePixelRatio,
    panelBottom: panel.bottom, panelRight: panel.right, innerHeight, innerWidth };
})()`;

interface DisplayState {
  scale: string; buffer: number; client: number; ratio: number;
  panelBottom: number; panelRight: number; innerHeight: number; innerWidth: number;
}

/** The Display settings in the real window: Ctrl+Plus, Ctrl+Minus and Ctrl+0 change the interface size and leave the
 *  window's own zoom alone; performance mode halves the drawing buffer; the buffer follows the screen's pixel ratio
 *  when it changes (the window's zoom factor changes it here); at the largest interface size the panel stays inside
 *  the window and a real mouse click reaches a control in it. The page's stored settings are put back afterwards. */
export async function displayProbe(page: WebContents) {
  const saved = await page.executeJavaScript(`localStorage.getItem(${JSON.stringify(PAGE_SETTINGS_KEY)})`) as string | null;
  const state = async () => await page.executeJavaScript(DISPLAY_STATE) as DisplayState;
  const run = (code: string) => page.executeJavaScript(code, true);
  const initial = await run(`({
    open: document.getElementById("display").open,
    size: document.getElementById("uiSize").value,
    performance: document.getElementById("performance").checked
  })`) as { open: boolean; size: string; performance: boolean };
  const setDisplay = (open: boolean, size: string, performance: boolean) => run(`(() => {
    document.getElementById("display").open = ${open};
    const box = document.getElementById("performance");
    if (box.checked !== ${performance}) box.click();
    const size = document.getElementById("uiSize");
    size.value = ${JSON.stringify(size)};
    size.dispatchEvent(new Event("change"));
  })()`);
  try {
    page.focus();
    await run("document.activeElement?.blur?.()");
    await setDisplay(true, "100", false);
    const start = await state();
    await press(page, "=", ["control"]);
    const larger = (await state()).scale;
    await press(page, "-", ["control"]);
    await press(page, "-", ["control"]);
    const smaller = (await state()).scale;
    await press(page, "0", ["control"]);
    const reset = (await state()).scale;
    const windowZoomUntouched = page.getZoomFactor() === 1;

    await run(`document.getElementById("performance").click()`);
    await sleep(300);
    const half = await state();
    await run(`document.getElementById("performance").click()`);
    await sleep(300);
    const full = await state();

    page.setZoomFactor(1.25);
    await sleep(700);
    const zoomed = await state();
    page.setZoomFactor(1);
    await sleep(500);

    await run(`(() => { const size = document.getElementById("uiSize"); size.value = "200"; size.dispatchEvent(new Event("change")); })()`);
    await sleep(300);
    const largest = await state();
    const target = await page.executeJavaScript(`(() => {
      const box = document.getElementById("performance");
      box.scrollIntoView({ block: "center" });
      const r = box.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    })()`) as { x: number; y: number };
    await sleep(200);
    page.sendInputEvent({ type: "mouseDown", x: target.x, y: target.y, button: "left", clickCount: 1 });
    page.sendInputEvent({ type: "mouseUp", x: target.x, y: target.y, button: "left", clickCount: 1 });
    await sleep(300);
    const clicked = await page.executeJavaScript(`document.getElementById("performance").checked`) as boolean;

    const ratio = (s: DisplayState) => Math.min(s.ratio, 2);
    return {
      ctrl_plus_makes_it_larger: larger === "1.1",
      ctrl_minus_twice_makes_it_smaller: smaller === "0.9",
      ctrl_0_resets_it: reset === "1",
      window_zoom_untouched: windowZoomUntouched,
      performance_halves_the_buffer: Math.abs(half.buffer - Math.floor(half.client * ratio(half) * 0.5)) <= 1 &&
        half.buffer < full.buffer,
      full_buffer_is_client_times_ratio: Math.abs(full.buffer - Math.floor(full.client * ratio(full))) <= 1,
      buffer_follows_a_changed_pixel_ratio: zoomed.ratio !== start.ratio &&
        Math.abs(zoomed.buffer - Math.floor(zoomed.client * ratio(zoomed))) <= 1,
      largest_size_panel_inside_window: largest.scale === "2" && largest.panelBottom <= largest.innerHeight &&
        largest.panelRight <= largest.innerWidth,
      click_reaches_panel_at_largest_size: clicked,
    };
  } finally {
    // Whatever happened above, the page goes back to the sizes it had and the person's stored settings are put back.
    try {
      page.setZoomFactor(1);
      await setDisplay(initial.open, initial.size, initial.performance);
    } finally {
      await page.executeJavaScript(saved === null
        ? `localStorage.removeItem(${JSON.stringify(PAGE_SETTINGS_KEY)})`
        : `localStorage.setItem(${JSON.stringify(PAGE_SETTINGS_KEY)}, ${JSON.stringify(saved)})`);
    }
  }
}

/** Alt as a real key press: it shows the menu bar when not flying, and is held back in fly mode, which stays on
 *  (the menu bar would take the focus and end the mouse capture). Starting fly mode may mark its first-time notice
 *  as seen in the page's stored settings, which the program shares with the person's own; they are put back. */
async function menuBarProbe(window: BrowserWindow, page: WebContents) {
  const saved = await page.executeJavaScript(`localStorage.getItem(${JSON.stringify(PAGE_SETTINGS_KEY)})`) as string | null;
  page.focus();
  await press(page, "Alt");
  const altShowsBar = window.isMenuBarVisible();
  window.setMenuBarVisibility(false);
  page.focus();
  await sleep(300);
  const flyKey = await page.executeJavaScript(FLY_START, true) as string;
  await sleep(600);
  const flyStarted = await page.executeJavaScript(FLYING) as boolean;
  await press(page, "Alt");
  const barHiddenWhileFlying = !window.isMenuBarVisible();
  const stillFlying = await page.executeJavaScript(FLYING) as boolean;
  await press(page, "Escape");
  const flyLeft = !(await page.executeJavaScript(`!document.getElementById("flyBadge").hidden`) as boolean);
  if (!flyLeft) await page.executeJavaScript("document.exitPointerLock()");
  window.setMenuBarVisibility(false);
  await page.executeJavaScript(saved === null
    ? `localStorage.removeItem(${JSON.stringify(PAGE_SETTINGS_KEY)})`
    : `localStorage.setItem(${JSON.stringify(PAGE_SETTINGS_KEY)}, ${JSON.stringify(saved)})`);
  const restored = await page.executeJavaScript(`localStorage.getItem(${JSON.stringify(PAGE_SETTINGS_KEY)})`) === saved;
  return {
    alt_shows_bar: altShowsBar, fly_key: flyKey, fly_started: flyStarted, alt_held_back_while_flying: barHiddenWhileFlying,
    still_flying_after_alt: stillFlying, escape_leaves_fly_mode: flyLeft, page_settings_restored: restored,
  };
}

export async function selfCheck(
  window: BrowserWindow, picture: string, levelDir: string | null, menu: { packaged: boolean; menu: MenuSummary[] },
): Promise<number> {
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
  await page.executeJavaScript(HELP_SCRIPT);
  const help = await page.executeJavaScript(HELP_PROBE) as { opened: boolean; characters: number; closed: boolean };
  const helpFocus = await helpFocusProbe(page);
  const displayChecks = await displayProbe(page);
  const menuFound = menuProblems(menu.menu, expectedMenu(menu.packaged));
  const menuBar = await menuBarProbe(window, page);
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
    packaged: menu.packaged,
    menu: menu.menu,
    menu_problems: menuFound,
    menu_bar_hidden: window.isMenuBarAutoHide() && !window.isMenuBarVisible(),
    help,
    help_ok: help.opened && help.characters > 500 && help.closed,
    help_focus: helpFocus,
    help_focus_ok: Object.values(helpFocus).every((value) => value === true),
    display: displayChecks,
    display_ok: Object.values(displayChecks).every((value) => value === true),
    menu_bar: menuBar,
    menu_bar_ok: Object.entries(menuBar).every(([name, value]) => name === "fly_key" || value === true),
  };
  process.stdout.write(JSON.stringify(result) + "\n");
  return result.drawn && result.nothing_reachable && !result.node_in_page && result.other_permissions_denied &&
    result.pointer_capture_granted && result.window_title_ok && menuFound.length === 0 && result.menu_bar_hidden &&
    result.help_ok && result.help_focus_ok && result.display_ok && result.menu_bar_ok ? 0 : 1;
}
