/** The page: fills the panel, loads levels and passes the panel's settings on to the 3D view. */
import { COLLISION_KINDS, CollisionScene, type CollisionKind, type CollisionPart } from "./collisionScene.ts";
import { ExtrasScene } from "./extrasScene.ts";
import { entryText, findEntry, groupEntries, localLevels, serverLevels, sortEntries, type LevelEntry } from "./dataSource.ts";
import { Legend } from "./legend.ts";
import { LevelFormatError, parseLevel, type Level } from "./levelFormat.ts";
import { LevelScene, type ColourMode } from "./levelScene.ts";
import { describeLevel, describeTrigger, notDrawnYet } from "./summary.ts";
import { describeSetup, isOtherSchema, isSetupStatus, type SetupStatus } from "./setupText.ts";
import { describeShape, findTrigger, TriggerScene } from "./triggerScene.ts";
import { keyName } from "./flyCamera.ts";
import { HELP_EVENT, helpSections, inlineParts } from "./helpText.ts";
import { Dialogs, tabTarget } from "./modal.ts";
import {
  DEFAULT_UI_SIZE, renderScaleOf, resolveUiSize, sizeCommand, stepUiSize, uiScaleOf, UI_SIZES,
} from "./display.ts";
import { addBookmark, readBook, removeBookmark, type BookmarkBook } from "./bookmarks.ts";
import { describeMeasurement, formatPoint, type Point } from "./measure.ts";
import { checkKeyChoice, commandModifierHeld, isTextEntry, resolveKeys } from "./shortcuts.ts";
import { Viewer } from "./viewer.ts";

function element<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

const levelSelect = element<HTMLSelectElement>("level");
const status = element<HTMLDivElement>("status");
const showGeometry = element<HTMLInputElement>("showGeometry");
const opacity = element<HTMLInputElement>("opacity");
const colour = element<HTMLSelectElement>("colour");
const missing = element<HTMLDetailsElement>("missing");
const missingList = element<HTMLUListElement>("missingList");
const local = element<HTMLDetailsElement>("local");
const showTriggers = element<HTMLInputElement>("showTriggers");
const showSurfaces = element<HTMLInputElement>("showSurfaces");
const showSky = element<HTMLInputElement>("showSky");
const showSplines = element<HTMLInputElement>("showSplines");
const showMarkers = element<HTMLInputElement>("showMarkers");
const markerKinds = element<HTMLDivElement>("markerKinds");
let currentExtras: ExtrasScene | null = null;
const markerKindChoices = new Map<string, boolean>(); // kind -> shown; carried over from level to level

function setExtras(extras: ExtrasScene | null): void {
  extras?.setSplinesVisible(showSplines.checked);
  extras?.setMarkersVisible(showMarkers.checked);
  extras?.setSkyVisible(showSky.checked);
  for (const { kind } of extras?.kinds() ?? []) extras!.setKindVisible(kind, markerKindChoices.get(kind) ?? true);
  viewer.showExtras(extras);
  currentExtras?.dispose();
  currentExtras = extras;
  renderMarkerKinds();
}

/** One checkbox per kind of marker in the level (lights, fog, particles ...), under the master checkbox. */
function renderMarkerKinds(): void {
  const kinds = currentExtras?.kinds() ?? [];
  markerKinds.hidden = !showMarkers.checked || kinds.length === 0;
  markerKinds.replaceChildren(...kinds.map(({ kind, count, colour }) => {
    const label = document.createElement("label");
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = markerKindChoices.get(kind) ?? true;
    box.addEventListener("change", () => {
      markerKindChoices.set(kind, box.checked);
      currentExtras?.setKindVisible(kind, box.checked);
      viewer.requestRender();
    });
    const swatch = document.createElement("span");
    swatch.className = "swatch";
    swatch.style.background = `#${colour.toString(16).padStart(6, "0")}`;
    label.append(box, swatch, `${kind} (${count})`);
    return label;
  }));
}
const showCollision = element<HTMLInputElement>("showCollision");
const collisionOpacity = element<HTMLInputElement>("collisionOpacity");
const collisionOptions = element<HTMLDivElement>("collisionOptions");
let currentLevel: Level | null = null;
let currentCollision: CollisionScene | null = null;
// Carried over from level to level, like the marker kinds.
const collisionKindChoices = new Map<CollisionKind, boolean>([["neither", false], ["unknown", false]]);
const collisionPartChoices = new Map<CollisionPart, boolean>();
const COLLISION_PARTS: readonly { part: CollisionPart; label: string }[] = [
  { part: "meshes", label: "Mesh triangles" }, { part: "surfaces", label: "Surfaces" },
  { part: "shapes", label: "Spheres and boxes" },
];

function setCollision(collision: CollisionScene | null): void {
  viewer.showCollision(collision);
  currentCollision?.dispose();
  currentCollision = collision;
  renderCollisionOptions();
}

/** Build the collision layer of the level on screen when it is wanted and not built yet. It is built
 *  only on demand: the surfaces are decoded a second time for it. */
function ensureCollision(): string | null {
  if (!showCollision.checked || !currentLevel || currentCollision) return null;
  let collision: CollisionScene;
  try {
    collision = new CollisionScene(currentLevel);
  } catch (error) {
    return `The collision layer could not be shown: ${error instanceof Error ? error.message : String(error)}`;
  }
  for (const { kind } of COLLISION_KINDS) collision.setKindVisible(kind, collisionKindChoices.get(kind) ?? true);
  for (const { part } of COLLISION_PARTS) collision.setPartVisible(part, collisionPartChoices.get(part) ?? true);
  collision.setSkyVisible(showSky.checked);
  collision.setOpacity(Number(collisionOpacity.value));
  setCollision(collision);
  return null;
}

function checkbox(text: string, checked: boolean, changed: (checked: boolean) => void, colour?: number,
  note?: string): HTMLLabelElement {
  const label = document.createElement("label");
  if (note) label.title = note;
  const box = document.createElement("input");
  box.type = "checkbox";
  box.checked = checked;
  box.addEventListener("change", () => {
    changed(box.checked);
    viewer.requestRender();
  });
  label.append(box);
  if (colour !== undefined) {
    const swatch = document.createElement("span");
    swatch.className = "swatch";
    swatch.style.background = `#${colour.toString(16).padStart(6, "0")}`;
    label.append(swatch);
  }
  label.append(text);
  return label;
}

/** Under "Show collision": which parts (mesh triangles, surfaces, shapes) and which mask kinds to show. */
function renderCollisionOptions(): void {
  const collision = currentCollision;
  collisionOptions.hidden = !showCollision.checked || !collision;
  if (!collision) {
    collisionOptions.replaceChildren();
    return;
  }
  const parts = COLLISION_PARTS.map(({ part, label }) => checkbox(`${label} (${collision.count(part)})`,
    collisionPartChoices.get(part) ?? true, (checked) => {
      collisionPartChoices.set(part, checked);
      currentCollision?.setPartVisible(part, checked);
    }));
  const kinds = COLLISION_KINDS.filter(({ kind }) => collision.stats.byKind[kind] > 0)
    .map(({ kind, label, colour, note }) => checkbox(`${label} (${collision.stats.byKind[kind].toLocaleString("en-US")})`,
      collisionKindChoices.get(kind) ?? true, (checked) => {
        collisionKindChoices.set(kind, checked);
        currentCollision?.setKindVisible(kind, checked);
      }, colour, note));
  const breakLine = document.createElement("span");
  breakLine.className = "break";
  collisionOptions.replaceChildren(...parts, breakLine, ...kinds);
}
const triggerFilter = element<HTMLInputElement>("triggerFilter");
const info = element<HTMLDivElement>("info");
const infoBody = element<HTMLDivElement>("infoBody");

// Remembered between visits. Storage can be unavailable (private windows), so every access is guarded.
const SETTINGS_KEY = "walle-level-viewer";
interface Settings {
  level?: string; opacity?: string; colour?: string; collision?: boolean; collisionOpacity?: string; sky?: boolean;
  flyKey?: string; hideKey?: string; // KeyboardEvent.code values
  seenFlyNotice?: boolean; seenHideNotice?: boolean; // the first-time explanations were shown
  uiScale?: number; performance?: boolean; // Display: the interface size in percent, and half-resolution drawing
  bookmarks?: BookmarkBook; // camera bookmarks by level
}
function readSettings(): Settings {
  try {
    return JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}") as Settings;
  } catch {
    return {};
  }
}
function saveSettings(): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({
      level: levelSelect.value, opacity: opacity.value, colour: colour.value,
      collision: showCollision.checked, collisionOpacity: collisionOpacity.value, sky: showSky.checked,
      flyKey: keys.fly, hideKey: keys.hide, seenFlyNotice: seen.fly, seenHideNotice: seen.hide,
      uiScale: uiSize, performance: performanceMode,
      bookmarks: book,
    } satisfies Settings));
  } catch {
    // not remembered; nothing else depends on it
  }
}

const viewer = new Viewer(element<HTMLCanvasElement>("view"));
// Development only (not in the built viewer): lets the console place the camera, e.g.
// walleViewer.lookFrom([0, 10, 0], [0, 0, -50]).
if (import.meta.env.DEV) (window as unknown as { walleViewer: Viewer }).walleViewer = viewer;
let entries: LevelEntry[] = [];
let current: LevelScene | null = null;
let currentTriggers: TriggerScene | null = null;
const legendView = new Legend(element<HTMLDivElement>("legend"), {
  changed: () => viewer.requestRender(),
  focus: (indices) => {
    if (currentTriggers) viewer.focus(currentTriggers.bounds(indices));
    if (indices.length === 1) selectTrigger(indices[0]);
  },
});

/** Show the details of one trigger and highlight it, or close the details (null). */
function selectTrigger(index: number | null): void {
  currentTriggers?.select(index);
  viewer.requestRender();
  if (index === null || !currentTriggers) {
    info.hidden = true;
    return;
  }
  const trigger = currentTriggers.triggers[index];
  const title = document.createElement("h2");
  title.textContent = trigger.label;
  const list = document.createElement("dl");
  for (const row of describeTrigger(trigger, describeShape(trigger), currentLevel?.platform ?? "pc",
    currentLevel?.game)) {
    const term = document.createElement("dt");
    term.textContent = row.term;
    const value = document.createElement(row.term === "Properties" ? "pre" : "dd");
    value.textContent = row.value;
    if (row.warn) value.className = "noskip";
    list.append(term, value);
  }
  infoBody.replaceChildren(title, list);
  info.hidden = false;
  info.scrollTop = 0;
}
viewer.onPick = (index) => selectTrigger(index);
let loads = 0;

function say(text: string, problem = false): void {
  status.textContent = text;
  status.classList.toggle("problem", problem);
}

function style() {
  return { colour: colour.value as ColourMode, opacity: Number(opacity.value) };
}

/** Remove the level on screen, so a level that could not be shown is not mistaken for the selected one. */
function clearLevel(): void {
  viewer.show(null);
  current?.dispose();
  current = null;
  currentLevel = null;
  levelChanged();
  setTriggers(null);
  setExtras(null);
  setCollision(null);
  missing.hidden = true;
}

function setTriggers(triggers: TriggerScene | null): void {
  selectTrigger(null);
  viewer.showTriggers(triggers);
  legendView.setScene(triggers);
  currentTriggers?.dispose();
  currentTriggers = triggers;
}

/** Things to tell the user about how the viewer was opened (a level or trigger that was not found),
 *  shown once under the first level that appears. */
const startNotes: string[] = [];

function showLevel(level: Level): void {
  const scene = new LevelScene(level, { compressedTextures: viewer.supportsCompressedTextures() });
  scene.setStyle(style());
  scene.setVisible(showGeometry.checked);
  scene.setSurfacesVisible(showSurfaces.checked);
  scene.setSkyVisible(showSky.checked);
  viewer.show(scene);
  current?.dispose();
  current = scene;
  setTriggers(new TriggerScene(level.triggers));
  setExtras(new ExtrasScene(level.splines, level.markers, new Set(level.nodes.flatMap((node, index) => (node.sky ? [index] : [])))));
  currentLevel = level;
  levelChanged();
  setCollision(null);
  const collisionProblem = ensureCollision();
  if (collisionProblem) startNotes.push(collisionProblem);
  viewer.fit();
  if (pendingTrigger !== undefined) {
    const wanted = pendingTrigger;
    pendingTrigger = undefined; // for the first level shown only
    const hit = findTrigger(level.triggers, wanted);
    if (hit) {
      viewer.focus(currentTriggers!.bounds([hit.index]));
      selectTrigger(hit.index);
      if (hit.count > 1) startNotes.push(`${hit.count} triggers are called ${wanted}; the first is shown.`);
    } else {
      startNotes.push(`${level.level} has no trigger called ${wanted}.`);
    }
  }
  say(describeLevel(level, scene.stats) + startNotes.map((note) => `\n${note}`).join(""), startNotes.length > 0);
  startNotes.length = 0;
  const rows = notDrawnYet(level.coverage);
  missing.hidden = rows.length === 0;
  missingList.replaceChildren(...rows.map((row) => {
    const item = document.createElement("li");
    item.textContent = row;
    return item;
  }));
}

async function loadSelected(): Promise<void> {
  const entry = entries.find((candidate) => candidate.name === levelSelect.value);
  if (!entry) return;
  const load = ++loads;
  say(`Loading ${entry.name}…`);
  try {
    const level = parseLevel(await entry.load());
    if (load !== loads) return; // another level was chosen meanwhile
    showLevel(level);
    saveSettings();
  } catch (error) {
    if (load !== loads) return;
    clearLevel();
    const reason = error instanceof Error ? error.message : String(error);
    say(error instanceof LevelFormatError ? `${entry.name}: ${reason}` : `${entry.name} could not be shown: ${reason}`, true);
    // Level files from another version of the viewer: offer to extract them again rather than only an error.
    if (error instanceof LevelFormatError && isOtherSchema(reason) && setupAvailable) {
      void openSetup("These level files were written by another version of the viewer. Extract them again to see them.");
    }
  }
}

function offer(found: LevelEntry[], preferred?: string): void {
  found = sortEntries(found);
  entries = found;
  levelSelect.replaceChildren(...groupEntries(found).flatMap(({ game, entries: levels }): Node[] => {
    const options = levels.map((entry) => new Option(entryText(entry), entry.name));
    if (game === null) return options;
    const group = document.createElement("optgroup");
    group.label = game;
    group.append(...options);
    return [group];
  }));
  levelSelect.disabled = found.length === 0;
  if (found.length === 0) return;
  levelSelect.value = (findEntry(found, preferred) ?? found[0]).name;
  void loadSelected();
}

function pickedFiles(input: HTMLInputElement): void {
  const found = localLevels(Array.from(input.files ?? [])); // copied: clearing the input empties its list
  input.value = ""; // so that picking the same folder or file again is noticed
  if (found.length === 0) {
    say("None of the picked files is a level file. Level files are the .json files the extractor writes.", true);
    return;
  }
  offer(found, levelSelect.value);
}

levelSelect.addEventListener("change", () => void loadSelected());
showGeometry.addEventListener("change", () => {
  current?.setVisible(showGeometry.checked);
  viewer.requestRender();
});
showSurfaces.addEventListener("change", () => {
  current?.setSurfacesVisible(showSurfaces.checked);
  viewer.requestRender();
});
showSky.addEventListener("change", () => {
  current?.setSkyVisible(showSky.checked);
  currentCollision?.setSkyVisible(showSky.checked);
  currentExtras?.setSkyVisible(showSky.checked);
  saveSettings();
  viewer.requestRender();
});
showSplines.addEventListener("change", () => {
  currentExtras?.setSplinesVisible(showSplines.checked);
  viewer.requestRender();
});
showMarkers.addEventListener("change", () => {
  currentExtras?.setMarkersVisible(showMarkers.checked);
  renderMarkerKinds();
  viewer.requestRender();
});
for (const control of [opacity, colour]) {
  control.addEventListener("input", () => {
    current?.setStyle(style());
    viewer.requestRender();
    saveSettings();
  });
}
showCollision.addEventListener("change", () => {
  const problem = showCollision.checked ? ensureCollision() : null;
  if (problem && currentLevel && current) say(`${describeLevel(currentLevel, current.stats)}\n${problem}`, true);
  currentCollision?.setVisible(showCollision.checked);
  renderCollisionOptions();
  viewer.requestRender();
  saveSettings();
});
collisionOpacity.addEventListener("input", () => {
  currentCollision?.setOpacity(Number(collisionOpacity.value));
  viewer.requestRender();
  saveSettings();
});
element<HTMLButtonElement>("fit").addEventListener("click", () => viewer.fit());
showTriggers.addEventListener("change", () => legendView.setEnabled(showTriggers.checked));
triggerFilter.addEventListener("input", () => legendView.setFilter(triggerFilter.value));
element<HTMLButtonElement>("showAll").addEventListener("click", () => legendView.setAll(true));
element<HTMLButtonElement>("hideAll").addEventListener("click", () => legendView.setAll(false));
element<HTMLButtonElement>("expandAll").addEventListener("click", () => legendView.expandAll(true));
element<HTMLButtonElement>("collapseAll").addEventListener("click", () => legendView.expandAll(false));
element<HTMLButtonElement>("infoClose").addEventListener("click", () => selectTrigger(null));
for (const id of ["folderInput", "fileInput"]) {
  const input = element<HTMLInputElement>(id);
  input.addEventListener("change", () => pickedFiles(input));
}

const settings = readSettings();

// ----- Keys: fly mode and hiding the interface. Both keys can be changed in the panel and are remembered.
// A saved key that is no longer allowed (see shortcuts.ts) or clashes with the other falls back to its default.
const keys = resolveKeys({ fly: settings.flyKey, hide: settings.hideKey }, { fly: "KeyF", hide: "ShiftRight" });
let choosing: "fly" | "hide" | null = null; // waiting for the next key press to set this shortcut
const seen = { fly: settings.seenFlyNotice === true, hide: settings.seenHideNotice === true };

// ----- Display (src/display.ts): the interface size and the performance mode, both remembered. A saved size that is
// not one of the choices falls back to 100 %.
let uiSize = resolveUiSize(settings.uiScale);
let performanceMode = settings.performance === true;
const uiSizeSelect = element<HTMLSelectElement>("uiSize");
const performanceBox = element<HTMLInputElement>("performance");
uiSizeSelect.replaceChildren(...UI_SIZES.map((size) =>
  Object.assign(document.createElement("option"), { value: String(size), textContent: `${size} %` })));

function applyDisplay(): void {
  document.documentElement.style.setProperty("--ui-scale", String(uiScaleOf(uiSize)));
  uiSizeSelect.value = String(uiSize);
  performanceBox.checked = performanceMode;
  viewer.setRenderScale(renderScaleOf(performanceMode));
}

function setUiSize(size: number): void {
  uiSize = size;
  applyDisplay();
  saveSettings();
  viewer.requestRender();
}

uiSizeSelect.addEventListener("change", () => setUiSize(resolveUiSize(Number(uiSizeSelect.value))));
performanceBox.addEventListener("change", () => {
  performanceMode = performanceBox.checked;
  applyDisplay();
  saveSettings();
});
applyDisplay();

// ----- Dialogs (src/modal.ts): the setup screen, the first-time notices and Help. While one is open, the rest of the
// page is inert and Tab stays inside it; on closing, the focus goes back to where it was.
const dialogs = new Dialogs<HTMLElement>(() => Array.from(document.body.children, (part) => part as HTMLElement));

function showDialog(layer: HTMLElement): void {
  const focused = document.activeElement instanceof HTMLElement && !layer.contains(document.activeElement)
    ? document.activeElement : null;
  layer.hidden = false;
  dialogs.show(layer, focused);
}

function hideDialog(layer: HTMLElement): void {
  layer.hidden = true;
  dialogs.hide(layer)?.focus();
}

/** The controls Tab stops at in a dialog, in order: enabled and shown. */
function tabStops(layer: HTMLElement): HTMLElement[] {
  return Array.from(layer.querySelectorAll<HTMLElement>("button, input, select, textarea, a[href], [tabindex]"))
    .filter((control) => control.tabIndex >= 0 && !control.matches(":disabled") && control.getClientRects().length > 0);
}

window.addEventListener("keydown", (event) => {
  const top = dialogs.top;
  if (event.code !== "Tab" || top === null || event.ctrlKey || event.altKey || event.metaKey) return;
  const stops = tabStops(top);
  const next = tabTarget(stops.length, stops.indexOf(document.activeElement as HTMLElement), event.shiftKey);
  if (next === null) return; // the page's own order stays inside the dialog
  event.preventDefault();
  stops[next]?.focus();
}, true); // before the other key handlers, which may stop at an open dialog

// ----- First-time notices: before the first fly and the first hide, say what happens and how to get back.
const notice = element<HTMLDivElement>("notice");
let noticeAction: (() => void) | null = null;

function closeNotice(confirmed: boolean): void {
  const action = noticeAction;
  noticeAction = null;
  hideDialog(notice);
  if (confirmed) action?.(); // a click counts as the user's gesture, so the mouse capture is allowed
}

function showNotice(title: string, lines: string[], ok: string, action: () => void): void {
  if (viewer.isFlying) viewer.setFlying(false); // the pointer comes back, so the notice's buttons can be clicked
  element<HTMLElement>("noticeTitle").textContent = title;
  const list = document.createElement("ul");
  list.append(...lines.map((line) => Object.assign(document.createElement("li"), { textContent: line })));
  element<HTMLElement>("noticeBody").replaceChildren(list);
  element<HTMLButtonElement>("noticeOk").textContent = ok;
  noticeAction = action;
  showDialog(notice);
  // In a short window, start at the instructions. Tab brings the actions into view.
  const box = element<HTMLDivElement>("noticeBox");
  box.scrollTop = 0;
  if (box.scrollHeight > box.clientHeight) box.focus();
  else element<HTMLButtonElement>("noticeOk").focus();
}

element<HTMLButtonElement>("noticeOk").addEventListener("click", () => closeNotice(true));
element<HTMLButtonElement>("noticeCancel").addEventListener("click", () => closeNotice(false));

function startFlying(): void {
  if (viewer.isFlying || seen.fly) {
    viewer.toggleFlying();
    return;
  }
  showNotice("Fly mode", [
    "The mouse pointer is captured: move the mouse to look around (it disappears until you leave).",
    "W, A, S, D move; E goes up, Q goes down; the mouse wheel changes the speed.",
    `${keyName(keys.fly)} or Escape leaves fly mode and gives the pointer back.`,
    "An orange \"Fly mode\" label and a cross in the middle show while it is on.",
  ], "Start flying", () => {
    seen.fly = true;
    saveSettings();
    viewer.setFlying(true);
  });
}

function toggleInterface(): void {
  const hidden = document.body.classList.contains("ui-hidden");
  if (hidden || seen.hide) {
    document.body.classList.toggle("ui-hidden");
    viewer.requestRender();
    return;
  }
  showNotice("Hide the interface", [
    "Everything but the 3D view disappears: the panel, the legend, the details and the hints.",
    `Press ${keyName(keys.hide)} again to bring it all back.`,
    "The key can be changed in the Keys section of the panel.",
  ], "Hide it", () => {
    seen.hide = true;
    saveSettings();
    document.body.classList.add("ui-hidden");
    viewer.requestRender();
  });
}
const keyMessage = element<HTMLParagraphElement>("keyMessage");
const hint = element<HTMLDivElement>("hint");

function showKeys(): void {
  element<HTMLElement>("flyKeyName").textContent = choosing === "fly" ? "press a key" : keyName(keys.fly);
  element<HTMLElement>("hideKeyName").textContent = choosing === "hide" ? "press a key" : keyName(keys.hide);
}

/** The hint line at the bottom, the orange "Fly mode" label and the cross: what the view says about itself. */
function showFlyState(flying: boolean, captured: boolean): void {
  hint.textContent = flying
    ? `Fly: W A S D move · E / Q up and down · ${captured ? "mouse looks" : "mouse capture refused, so no mouse look"} · ` +
      `wheel = speed (${Math.round(viewer.flySpeed)}/s) · Ctrl+click = measure at the cross · ${keyName(keys.fly)} or Esc = leave`
    : `Left-drag = rotate · Right-drag = pan · Scroll = zoom · Click a box for details · Ctrl+click = measure · ` +
      `${keyName(keys.fly)} = fly · ${keyName(keys.hide)} = hide interface`;
  element<HTMLDivElement>("flyBadge").hidden = !flying;
  element<HTMLDivElement>("flyLabel").textContent = flying
    ? `Fly mode · ${Math.round(viewer.flySpeed)} units/s · ${keyName(keys.fly)} or Esc to leave` +
      (captured ? "" : " · mouse look unavailable")
    : "";
}

viewer.onFlyChange = showFlyState;
const CHANGE_BUTTONS = { fly: "flyKeyChange", hide: "hideKeyChange" } as const;
for (const which of ["fly", "hide"] as const) {
  element<HTMLButtonElement>(CHANGE_BUTTONS[which]).addEventListener("click", (event) => {
    choosing = which;
    keyMessage.textContent = "Press the new key (Escape cancels).";
    (event.currentTarget as HTMLButtonElement).blur(); // so Space or Enter is not taken by the button
    showKeys();
  });
}

/** Leave the "press the new key" state without changing anything. It must not outlive the moment: a click
 *  elsewhere or a switch to another window ends it, so the next key goes where the user is typing. */
function stopChoosing(): void {
  if (!choosing) return;
  choosing = null;
  keyMessage.textContent = "";
  showKeys();
}
document.addEventListener("pointerdown", (event) => {
  const target = event.target instanceof Element ? event.target : null;
  if (!target?.closest("#flyKeyChange, #hideKeyChange")) stopChoosing();
}, true);
window.addEventListener("blur", stopChoosing);

const KEY_REFUSALS = {
  unknown: (_name: string) => "That key cannot be told apart from others; pick another key.",
  flying: (name: string) => `${name} is used while flying; pick another key.`,
  page: (name: string) => `${name} is needed to use the page or the window (moving between controls, activating them, ` +
    `scrolling, the menu bar, Help); pick another key.`,
  other: (name: string) => `${name} is already the other shortcut; pick another key.`,
} as const;

// ----- Help: how to use the viewer (src/helpText.ts), opened by F1 or the menu bar's Help entry, which sends
// HELP_EVENT from the main process. Built anew on each opening, so it shows the keys as they are now.
const help = element<HTMLDivElement>("help");
const helpBody = element<HTMLDivElement>("helpBody");

function inlineText(text: string): Node[] {
  return inlineParts(text).map((part) => part.style === "plain"
    ? document.createTextNode(part.text)
    : Object.assign(document.createElement(part.style === "bold" ? "strong" : "code"), { textContent: part.text }));
}

function renderHelp(): void {
  const parts: HTMLElement[] = [];
  const add = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string): HTMLElementTagNameMap[K] => {
    const made = document.createElement(tag);
    if (text !== undefined) made.append(...inlineText(text));
    return made;
  };
  for (const section of helpSections(keys)) {
    parts.push(add("h3", section.title));
    for (const block of section.blocks) {
      if (block.kind === "paragraph") {
        parts.push(add("p", block.text));
      } else if (block.kind === "list") {
        const list = add("ul");
        list.append(...block.items.map((item) => add("li", item)));
        parts.push(list);
      } else {
        const table = add("table");
        const head = add("tr");
        head.append(...block.head.map((cell) => add("th", cell)));
        table.append(head, ...block.rows.map((row) => {
          const line = add("tr");
          line.append(...row.map((cell) => add("td", cell)));
          return line;
        }));
        parts.push(table);
      }
    }
  }
  helpBody.replaceChildren(...parts);
}

function openHelp(): void {
  if (viewer.isFlying) viewer.setFlying(false); // the pointer comes back, so the panel can be scrolled and closed
  stopChoosing();
  renderHelp();
  showDialog(help);
  helpBody.scrollTop = 0;
  helpBody.focus(); // arrow keys and Page Down scroll the text
}

function closeHelp(): void {
  hideDialog(help);
}

window.addEventListener(HELP_EVENT, openHelp);
element<HTMLButtonElement>("helpClose").addEventListener("click", closeHelp);
help.addEventListener("click", (event) => { if (event.target === help) closeHelp(); }); // a click beside the panel

window.addEventListener("keydown", (event) => {
  // Ctrl+Plus, Ctrl+Minus, Ctrl+0: the interface size, also from a text field or behind a dialog (but not while a
  // shortcut key is being chosen, which takes every key).
  const size = choosing ? null : sizeCommand(event);
  if (size) {
    event.preventDefault();
    setUiSize(size === "reset" ? DEFAULT_UI_SIZE : stepUiSize(uiSize, size === "larger" ? 1 : -1));
    return;
  }
  if (!help.hidden) {
    if (event.code === "Escape" || event.code === "F1") {
      event.preventDefault();
      if (!event.repeat) closeHelp();
    }
    return; // the panel is on top: no shortcuts behind it
  }
  if (!notice.hidden) {
    if (event.code === "Escape") closeNotice(false);
    return; // Enter and Space reach the focused button
  }
  if (choosing) {
    if (isTextEntry(event.target as HTMLElement | null)) {
      stopChoosing(); // typing in a field is not choosing a key; the character goes to the field
      return;
    }
    event.preventDefault();
    const which = choosing;
    if (event.code === "Escape") {
      stopChoosing();
      return;
    }
    const choice = checkKeyChoice(event.code, which === "fly" ? keys.hide : keys.fly);
    if (!choice.ok) {
      keyMessage.textContent = KEY_REFUSALS[choice.why](keyName(event.code));
      return;
    }
    keys[which] = event.code;
    keyMessage.textContent = `${which === "fly" ? "Fly mode" : "Hide interface"}: ${keyName(event.code)}.`;
    saveSettings();
    choosing = null;
    showKeys();
    showFlyState(viewer.isFlying, viewer.isCaptured);
    return;
  }
  if (event.code === "F1") { // also from a text field, as in other programs
    event.preventDefault();
    if (!event.repeat) openHelp();
    return;
  }
  if (event.repeat || isTextEntry(event.target as HTMLElement | null) || commandModifierHeld(event)) return;
  if (event.code === "Escape" && !viewer.isFlying && measureFrom) {
    clearMeasure();
    return;
  }
  if (event.code === keys.hide) {
    event.preventDefault();
    toggleInterface();
  } else if (event.code === keys.fly) {
    event.preventDefault();
    startFlying();
  }
});
showKeys();
showFlyState(false, false);

// ----- Readout: the point under the mouse (or the cross while flying), and the camera.
const cursorLine = element<HTMLDivElement>("cursorLine");
const cameraLine = element<HTMLDivElement>("cameraLine");
viewer.onPointer = (at) => {
  cursorLine.textContent = at
    ? `Cursor ${formatPoint(at.point)}${at.node ? ` · node ${at.node}` : ""}`
    : "Cursor: no geometry here";
  cameraLine.textContent = `Camera ${formatPoint(viewer.cameraPosition())}`;
};
cursorLine.textContent = "Cursor: move the mouse over the level";

// ----- Measuring: Ctrl+click a first point, then a second; Escape or Clear removes it.
let measureFrom: Point | null = null;
let measureTo: Point | null = null;
const measureBox = element<HTMLDivElement>("measureBox");
const measureLines = element<HTMLDivElement>("measureLines");

function showMeasure(note?: string): void {
  viewer.showMeasure(measureFrom, measureTo);
  measureBox.hidden = !measureFrom && !note;
  const lines = !measureFrom ? [] : measureTo ? describeMeasurement(measureFrom, measureTo)
    : [`From ${formatPoint(measureFrom)}`, "Ctrl+click a second point."];
  if (note) lines.push(note);
  measureLines.replaceChildren(...lines.map((line) => Object.assign(document.createElement("div"), { textContent: line })));
}

function clearMeasure(): void {
  measureFrom = null;
  measureTo = null;
  showMeasure();
}

viewer.onMeasureClick = (at) => {
  if (!at) {
    showMeasure("Nothing drawn there to measure from.");
    return;
  }
  if (!measureFrom || measureTo) {
    measureFrom = at.point;
    measureTo = null;
  } else {
    measureTo = at.point;
  }
  showMeasure();
};
element<HTMLButtonElement>("measureClear").addEventListener("click", clearMeasure);

// ----- Camera bookmarks, per level, remembered with the settings.
let book: BookmarkBook = readBook(settings.bookmarks);
const bookmarkName = element<HTMLInputElement>("bookmarkName");
const bookmarkList = element<HTMLOListElement>("bookmarkList");
const bookmarkMessage = element<HTMLParagraphElement>("bookmarkMessage");

function renderBookmarks(): void {
  const level = currentLevel?.level;
  const list = level ? book[level] ?? [] : [];
  element<HTMLButtonElement>("bookmarkSave").disabled = !level;
  bookmarkList.replaceChildren(...list.map((mark, index) => {
    const item = document.createElement("li");
    const go = Object.assign(document.createElement("button"), { type: "button", className: "go", textContent: mark.name,
      title: `Go to ${mark.name}: camera at ${formatPoint(mark.position, 1)}` });
    go.addEventListener("click", () => {
      viewer.setCameraState(mark);
      bookmarkMessage.textContent = "";
    });
    const remove = Object.assign(document.createElement("button"), { type: "button", textContent: "×", title: `Delete ${mark.name}` });
    remove.addEventListener("click", () => {
      book = removeBookmark(book, level!, index);
      saveSettings();
      bookmarkMessage.textContent = `Deleted ${mark.name}.`;
      renderBookmarks();
    });
    item.append(go, " ", remove);
    return item;
  }));
  if (level && list.length === 0) bookmarkMessage.textContent ||= "No bookmarks for this level yet.";
}

function saveBookmark(): void {
  const level = currentLevel?.level;
  if (!level) return;
  const { book: next, result, name } = addBookmark(book, level, { name: bookmarkName.value, ...viewer.cameraState() });
  if (result === "full") {
    bookmarkMessage.textContent = "This level has the most bookmarks it can keep; delete one first.";
    return;
  }
  book = next;
  saveSettings();
  bookmarkMessage.textContent = `${result === "replaced" ? "Replaced" : "Saved"} ${name}.`;
  bookmarkName.value = "";
  renderBookmarks();
}

element<HTMLButtonElement>("bookmarkSave").addEventListener("click", saveBookmark);
bookmarkName.addEventListener("keydown", (event) => { if (event.key === "Enter") saveBookmark(); });

/** A level was shown or removed: its own bookmarks, and no measurement left over from the last one. */
function levelChanged(): void {
  clearMeasure();
  bookmarkMessage.textContent = "";
  renderBookmarks();
}
if (settings.opacity) opacity.value = settings.opacity;
if (settings.colour) colour.value = settings.colour;
if (settings.collision) showCollision.checked = true;
if (settings.sky) showSky.checked = true;
if (settings.collisionOpacity) collisionOpacity.value = settings.collisionOpacity;

/** What the viewer was opened on: `#level=NAME&trigger=LABEL`, set by the desktop app's options. */
function requested(name: "level" | "trigger"): string | undefined {
  try {
    return new URLSearchParams(location.hash.slice(1)).get(name) ?? undefined;
  } catch {
    return undefined;
  }
}
let pendingTrigger = requested("trigger");

// ----- First-run flow (desktop app only): extract the levels from a picked WORLD folder.
const setupBox = element<HTMLDivElement>("setup");
let setupAvailable = false;
let setupTimer: number | null = null;
let lastJobRunning = false;

async function setupRequest(action: string, method = "POST"): Promise<unknown> {
  const response = await fetch(`setup/${action}`, { method, cache: "no-store" });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function fetchSetupStatus(): Promise<SetupStatus | null> {
  try {
    const status = await setupRequest("status", "GET");
    return isSetupStatus(status) ? status : null;
  } catch {
    return null; // the development page or a plain browser: no main process to ask
  }
}

function renderSetup(status: SetupStatus, note?: string): void {
  const view = describeSetup(status);
  element<HTMLDListElement>("setupFacts").replaceChildren(...view.facts.flatMap((fact) => {
    const term = Object.assign(document.createElement("dt"), { textContent: fact.term });
    const value = Object.assign(document.createElement("dd"), { textContent: fact.value });
    if (fact.problem) value.className = "problem";
    return [term, value];
  }));
  const extract = element<HTMLButtonElement>("setupExtract");
  extract.disabled = !view.canExtract;
  extract.textContent = view.extractLabel;
  element<HTMLButtonElement>("setupPickGame").disabled = view.running;
  element<HTMLButtonElement>("setupPickPsp").disabled = view.running;
  element<HTMLButtonElement>("setupClearGame").hidden = !status.gameFolder;
  element<HTMLButtonElement>("setupClearGame").disabled = view.running;
  element<HTMLButtonElement>("setupClearPsp").hidden = !status.pspFolder;
  element<HTMLButtonElement>("setupClearPsp").disabled = view.running;
  element<HTMLButtonElement>("setupPickLevels").disabled = view.running;
  element<HTMLButtonElement>("setupCancel").hidden = !view.running;
  element<HTMLButtonElement>("setupClose").hidden = !view.canClose;
  element<HTMLDivElement>("setupProgress").hidden = !view.progress;
  if (view.progress) {
    const bar = element<HTMLProgressElement>("setupBar");
    bar.max = view.progress.max;
    bar.value = view.progress.value;
    element<HTMLDivElement>("setupProgressText").textContent = view.progress.text;
  }
  if (note !== undefined) element<HTMLParagraphElement>("setupMessage").textContent = note;
  else if (view.message) element<HTMLParagraphElement>("setupMessage").textContent = view.message;
  element<HTMLUListElement>("setupFailed").replaceChildren(...view.failed.map((line) =>
    Object.assign(document.createElement("li"), { textContent: line })));
}

/** Ask the main process for the state and show it; when a run has just ended, load the levels it left. */
async function refreshSetup(note?: string): Promise<void> {
  const status = await fetchSetupStatus();
  if (!status) return;
  renderSetup(status, note);
  const justEnded = lastJobRunning && !status.job.running;
  lastJobRunning = status.job.running;
  // Whenever a run has ended with levels on disk (also one that failed for some level, or was stopped), list
  // them; the screen closes by itself only after a clean run, the others keep it open to say what went wrong.
  if (justEnded && (status.job.result === "ok" || status.levels > 0)) await levelsExtracted(status.job.result === "ok");
}

async function openSetup(reason = ""): Promise<void> {
  element<HTMLParagraphElement>("setupReason").textContent = reason;
  element<HTMLParagraphElement>("setupMessage").textContent = "";
  showDialog(setupBox);
  await refreshSetup();
  setupTimer ??= window.setInterval(() => void refreshSetup(), 700);
  element<HTMLButtonElement>("setupPickGame").focus();
}

function closeSetup(): void {
  hideDialog(setupBox);
  if (setupTimer !== null) window.clearInterval(setupTimer);
  setupTimer = null;
}

/** After a run: list the new levels and show one (the last one seen, else CO_PLANT, the first level). */
async function levelsExtracted(closeScreen: boolean): Promise<void> {
  const levels = await serverLevels();
  if (levels.length === 0) return;
  if (closeScreen) closeSetup();
  local.open = false;
  offer(levels, settings.level ?? "CO_PLANT");
}

element<HTMLButtonElement>("setupPickGame").addEventListener("click", async () => {
  element<HTMLParagraphElement>("setupMessage").textContent = "Waiting for the folder…";
  try {
    const answer = await setupRequest("pick-game") as { picked: boolean; game?: { ok: boolean; message: string | null; packs: number } };
    await refreshSetup(!answer.picked ? "" : answer.game?.ok ? `Found ${answer.game.packs} level packs.` : answer.game?.message ?? "");
  } catch (error) {
    await refreshSetup(`The folder could not be checked: ${(error as Error).message}`);
  }
});
element<HTMLButtonElement>("setupPickPsp").addEventListener("click", async () => {
  element<HTMLParagraphElement>("setupMessage").textContent = "Waiting for the folder…";
  try {
    const answer = await setupRequest("pick-psp") as { picked: boolean; game?: { ok: boolean; message: string | null; packs: number } };
    await refreshSetup(!answer.picked ? "" : answer.game?.ok ? `Found ${answer.game.packs} PSP level packs.` : answer.game?.message ?? "");
  } catch (error) {
    await refreshSetup(`The folder could not be checked: ${(error as Error).message}`);
  }
});
element<HTMLButtonElement>("setupClearGame").addEventListener("click", () =>
  void setupRequest("clear-game").then(() => refreshSetup("The game folder is no longer used.")));
element<HTMLButtonElement>("setupClearPsp").addEventListener("click", () =>
  void setupRequest("clear-psp").then(() => refreshSetup("The PSP's folder is no longer used.")));
element<HTMLButtonElement>("setupPickLevels").addEventListener("click", async () => {
  try {
    const answer = await setupRequest("pick-levels") as { picked: boolean; ok?: boolean; message?: string };
    await refreshSetup(answer.message ?? (answer.picked && answer.ok ? "The level files will go to the new folder." : ""));
  } catch (error) {
    await refreshSetup(`The folder could not be set: ${(error as Error).message}`);
  }
});
element<HTMLButtonElement>("setupExtract").addEventListener("click", async () => {
  try {
    const answer = await setupRequest("extract") as { started: boolean; message?: string };
    if (answer.started) lastJobRunning = true;
    await refreshSetup(answer.started ? "" : answer.message ?? "The extraction could not start.");
  } catch (error) {
    await refreshSetup(`The extraction could not start: ${(error as Error).message}`);
  }
});
element<HTMLButtonElement>("setupCancel").addEventListener("click", () => void setupRequest("cancel").then(() => refreshSetup()));
element<HTMLButtonElement>("setupClose").addEventListener("click", closeSetup);
element<HTMLButtonElement>("openSetup").addEventListener("click", () => void openSetup());

const setupStatusAtStart = await fetchSetupStatus();
setupAvailable = setupStatusAtStart !== null;
element<HTMLButtonElement>("openSetup").hidden = !setupAvailable;

const found = await serverLevels();
if (found.length > 0) {
  const wantedLevel = requested("level");
  if (wantedLevel !== undefined && !findEntry(found, wantedLevel)) {
    startNotes.push(`Level ${wantedLevel} was not found among the extracted levels.`);
  }
  offer(found, wantedLevel ?? settings.level);
} else if (setupAvailable) {
  say("No levels have been extracted yet.", false);
  missing.hidden = true;
  void openSetup("First start: the levels need to be extracted once from your game install.");
} else {
  say("No extracted levels were found in the viewer's level folder.\nRun the extractor first, or load local files below.", true);
  local.open = true;
  missing.hidden = true;
}
