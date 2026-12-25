/** The desktop app: one window showing the viewer, with the level files of one folder.
 *
 *  Options: --levels FOLDER (the extractor's output folder), --level NAME (shown first),
 *  --trigger LABEL (a trigger zone of that level to go to and show the details of),
 *  --self-check FILE.png (a test run: shows a level, saves a picture, checks the page's limits, quits).
 *
 *  The menu bar (desktop/menu.ts) is hidden until Alt or F10: Help opens the page's Help panel, About a message box.
 *
 *  The page gets no Node access, runs sandboxed, and can load only what desktop/files.ts allows. The first-run
 *  flow (desktop/setup.ts) answers its `asobo-viewer://app/setup/...` requests here: the main process shows the folder
 *  dialogs and runs the Python extractor; the page only asks and shows the progress. */
import { app, BrowserWindow, dialog, Menu, protocol, session } from "electron";
import fs from "node:fs";
import path from "node:path";
import { CONTENT_SECURITY_POLICY, parseArguments, resolveRequest, SCHEME, startUrl } from "./files.ts";
import { levelDataFolder } from "./levelFolder.ts";
import { aboutDetail, HELP_SCRIPT, menuTemplate, type MenuSummary } from "./menu.ts";
import { permissionAllowed } from "./permissions.ts";
import { selfCheck } from "./selfCheck.ts";
import {
  emptyJob, ExtractionJob, extractedLevels, findPython, inspectGameFolder, LEVEL_FOLDER_NAME, levelFolderFor,
  levelFolderForPick, levelFolderProblem, readSettings, writeSettings, type GameFolder, type PythonFound,
  type ViewerSettings,
} from "./setup.ts";
import { windowTitle } from "./version.ts";

const options = parseArguments(process.argv);
// Closing the program while extracting: the extractor gets this long to stop by itself before it is ended by force
// (then the index files are rebuilt); the program waits at most QUIT_MAX_WAIT_MS for all of it.
const QUIT_HARD_STOP_MS = 8000;
const QUIT_MAX_WAIT_MS = 120000;
const appDir = path.join(app.getAppPath(), "dist");

// The viewer's root folder: the program's own folder, or the repository when run from source.
const repoRoot = path.resolve(app.getAppPath(), "..");
const defaultLevelFolder = app.isPackaged
  ? path.join(path.dirname(process.execPath), LEVEL_FOLDER_NAME)
  : levelDataFolder(repoRoot);
// The extractor ships inside the program (resources/extractor); from source it is the repository's.
const extractorMain = app.isPackaged
  ? path.join(process.resourcesPath, "extractor", "main.py")
  : path.join(repoRoot, "extractor", "main.py");
// `--settings FILE` keeps a test run's settings apart from the user's.
const settingsFile = options.settings ? path.resolve(options.settings) : path.join(app.getPath("userData"), "viewer-settings.json");
let settings: ViewerSettings = readSettings(settingsFile);
let levelDir: string = levelFolderFor({ argument: options.levels, saved: settings.levelFolder, defaultFolder: defaultLevelFolder });
let python: PythonFound | null = null; // found on first need
let gameFolder: GameFolder | null = null;
let pspFolder: GameFolder | null = null;
let gameChecked: string | null = null; // the folder `gameFolder` is the check of (the last one picked)
let pspChecked: string | null = null;
let job: ExtractionJob | null = null;
let mainWindow: BrowserWindow | null = null;

function saveSettings(): void {
  try {
    writeSettings(settingsFile, settings);
  } catch {
    // not remembered; the next start asks again
  }
}

function pythonNow(): PythonFound {
  python ??= findPython();
  return python;
}

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
}

/** The game's folders as far as known: as picked (and kept), and the folders around WORLD that the checks found. The
 *  level files may not go into any of them (levelFolderProblem also recognises a game folder by its WORLD folder). */
function gameFolders(): (string | null | undefined)[] {
  return [settings.gameFolder, settings.pspFolder, gameFolder?.game_dir, pspFolder?.game_dir];
}

/** What the page shows on its first-run screen. */
function setupStatus(): Record<string, unknown> {
  const found = pythonNow();
  const problem = levelFolderProblem(levelDir, gameFolders());
  return {
    python: { ok: found.ok, version: found.version, message: found.message },
    levelFolder: levelDir,
    levelFolderChosen: !!settings.levelFolder && !options.levels,
    writable: problem === null,
    levelFolderProblem: problem,
    levels: extractedLevels(levelDir),
    gameFolder: settings.gameFolder ?? null,
    gameChecked,
    game: gameFolder,
    pspFolder: settings.pspFolder ?? null,
    pspChecked,
    psp: pspFolder,
    job: job ? job.state : emptyJob(),
  };
}

async function pickFolder(title: string, defaultPath?: string): Promise<string | null> {
  const options = { title, defaultPath, properties: ["openDirectory" as const, "dontAddToRecent" as const] };
  const result = mainWindow ? await dialog.showOpenDialog(mainWindow, options) : await dialog.showOpenDialog(options);
  return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0];
}

async function checkGameFolder(folder: string): Promise<GameFolder> {
  const found = pythonNow();
  if (!found.ok) return { ok: false, problem: "python", message: found.message, game_dir: null, packs: 0, story: false };
  gameChecked = folder;
  gameFolder = await inspectGameFolder(found, extractorMain, folder, "pc");
  if (gameFolder.ok) {
    settings = { ...settings, gameFolder: folder };
    saveSettings();
  }
  return gameFolder;
}

/** The PSP build's folder: optional, beside the PC game's. */
async function checkPspFolder(folder: string): Promise<GameFolder> {
  const found = pythonNow();
  if (!found.ok) return { ok: false, problem: "python", message: found.message, game_dir: null, packs: 0, story: false };
  pspChecked = folder;
  pspFolder = await inspectGameFolder(found, extractorMain, folder, "psp");
  if (pspFolder.ok) {
    settings = { ...settings, pspFolder: folder };
    saveSettings();
  }
  return pspFolder;
}

/** The page's first-run requests. GET status; POST to pick the game folder or the level folder, to start
 *  extracting and to cancel. Nothing else is done for the page, and nothing it sends is run or opened as a path:
 *  folders come from the dialogs (or, in a self-test, from the command line). */
async function setupRequest(request: Request, action: string): Promise<Response> {
  if (action === "status" && request.method === "GET") return json(setupStatus());
  if (request.method !== "POST") return new Response(null, { status: 405 });
  switch (action) {
    case "pick-game": {
      const folder = await pickFolder("Pick the game's WORLD folder", settings.gameFolder);
      return json(folder ? { picked: true, game: await checkGameFolder(folder) } : { picked: false });
    }
    case "pick-psp": {
      const folder = await pickFolder("Pick the PSP build's folder (PSP_GAME/USRDIR of the disc, or its WORLD folder)",
        settings.pspFolder);
      return json(folder ? { picked: true, game: await checkPspFolder(folder) } : { picked: false });
    }
    case "clear-game": {
      // The saved PC folder may be gone (a moved or removed install); without it, the PSP's levels can be extracted alone.
      const { gameFolder: _dropped, ...rest } = settings;
      settings = rest;
      gameFolder = null;
      gameChecked = null;
      saveSettings();
      return json({ cleared: true });
    }
    case "clear-psp": {
      const { pspFolder: _dropped, ...rest } = settings;
      settings = rest;
      pspFolder = null;
      pspChecked = null;
      saveSettings();
      return json({ cleared: true });
    }
    case "pick-levels": {
      if (options.levels) return json({ picked: false, message: "The level folder was given with --levels." });
      const picked = await pickFolder("Pick a folder for the level files", path.dirname(levelDir));
      if (!picked) return json({ picked: false });
      // A folder that holds other files gets a folder of its own for the levels, so nothing of the person's is replaced.
      const target = levelFolderForPick(picked);
      const problem = target.problem ?? levelFolderProblem(target.folder, gameFolders());
      if (problem) return json({ picked: true, ok: false, message: problem });
      levelDir = target.folder;
      settings = { ...settings, levelFolder: target.folder };
      saveSettings();
      return json({
        picked: true, ok: true,
        message: target.folder === picked ? `The level files will go to ${picked}.`
          : `That folder holds other files, so the level files will go to a folder of their own inside it: ${target.folder}`,
      });
    }
    case "extract": {
      if (job?.state.running) return json({ started: false, message: "An extraction is already running." });
      const found = pythonNow();
      if (!found.ok) return json({ started: false, message: found.message });
      if (!settings.gameFolder && !settings.pspFolder) return json({ started: false, message: "Pick the game's WORLD folder first." });
      if (settings.gameFolder && !gameFolder?.ok) await checkGameFolder(settings.gameFolder);
      if (settings.gameFolder && !gameFolder?.ok) {
        return json({ started: false, message: `The game folder ${settings.gameFolder} cannot be used: ` +
          `${gameFolder?.message ?? "it could not be checked."} Pick it again, or remove it` +
          `${settings.pspFolder ? " to extract the PSP's levels alone" : ""}.` });
      }
      if (settings.pspFolder && !pspFolder?.ok) await checkPspFolder(settings.pspFolder);
      if (settings.pspFolder && !pspFolder?.ok) {
        return json({ started: false, message: `The PSP's folder ${settings.pspFolder} cannot be used: ` +
          `${pspFolder?.message ?? "it could not be checked."} Pick it again, or remove it.` });
      }
      const problem = levelFolderProblem(levelDir, gameFolders());
      if (problem) return json({ started: false, message: problem });
      job = new ExtractionJob(found, extractorMain, settings.gameFolder ?? null, levelDir, settings.pspFolder ?? null);
      return json({ started: true });
    }
    case "cancel":
      job?.cancel();
      return json({ cancelled: !!job });
    default:
      return new Response(null, { status: 404 });
  }
}

protocol.registerSchemesAsPrivileged([
  { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

const SETUP_PREFIX = `${SCHEME}://app/setup/`;

async function respond(request: Request): Promise<Response> {
  if (request.url.startsWith(SETUP_PREFIX)) {
    const action = request.url.slice(SETUP_PREFIX.length).split(/[?#]/)[0];
    try {
      return await setupRequest(request, action);
    } catch (error) {
      return json({ error: (error as Error).message }, 500);
    }
  }
  if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405 });
  const target = resolveRequest(request.url, appDir, levelDir);
  if (target) {
    try {
      const data = await fs.promises.readFile(target.file);
      return new Response(request.method === "HEAD" ? null : data, {
        headers: {
          "Content-Type": target.type,
          "Content-Security-Policy": CONTENT_SECURITY_POLICY,
          "Cache-Control": "no-store", // a fresh extraction shows up on reload
          "X-Content-Type-Options": "nosniff",
        },
      });
    } catch {
      // missing or unreadable: same answer as for anything not allowed
    }
  }
  return new Response(null, { status: 404 });
}

/** Help: the page opens its own panel on this fixed event (desktop/menu.ts). */
function openHelp(): void {
  if (mainWindow && !mainWindow.isDestroyed()) void mainWindow.webContents.executeJavaScript(HELP_SCRIPT).catch(() => {});
}

function showAbout(): void {
  const options = {
    type: "info" as const, title: "About", message: windowTitle(), detail: aboutDetail(process.versions),
    buttons: ["OK"], noLink: true,
  };
  void (mainWindow ? dialog.showMessageBox(mainWindow, options) : dialog.showMessageBox(options));
}

/** The application menu as `--self-check` compares it with the planned one. */
function menuSummary(): MenuSummary[] {
  return (Menu.getApplicationMenu()?.items ?? []).map((menu) => ({
    label: menu.label,
    items: (menu.submenu?.items ?? []).map((item) => ({ label: item.label, role: item.role ?? null })),
  }));
}

function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1280,
    height: 800,
    title: windowTitle(),
    backgroundColor: "#1a1a1a",
    // The menu bar stays hidden until Alt or F10, as in a browser (desktop/menu.ts).
    autoHideMenuBar: true,
    show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, spellcheck: false },
  });
  window.once("ready-to-show", () => window.show());
  const contents = window.webContents;
  // The window's title carries the version; the page's own <title> must not replace it. (The event of the
  // window, not of its web contents: only that one keeps the native title from changing.)
  window.on("page-title-updated", (event) => event.preventDefault());
  contents.on("will-navigate", (event) => event.preventDefault()); // the page never leaves the viewer
  contents.on("will-redirect", (event) => event.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  void window.loadURL(startUrl(options.level, options.trigger));
  return window;
}

app.on("web-contents-created", (_event, contents) => {
  contents.on("will-attach-webview", (event) => event.preventDefault());
});

app.whenReady().then(async () => {
  const defaultSession = session.defaultSession;
  // Every permission is refused except capturing the mouse pointer (fly mode's mouse look), and that only
  // for the app's own page (desktop/permissions.ts, which the tests and `--self-check` cover).
  defaultSession.setPermissionRequestHandler((contents, permission, callback, details) =>
    callback(permissionAllowed(permission, details.requestingUrl ?? contents.getURL())));
  defaultSession.setPermissionCheckHandler((_contents, permission, origin) => permissionAllowed(permission, origin));
  // Belt and braces next to the page's content security policy: no request may leave the app.
  defaultSession.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: !details.url.startsWith(`${SCHEME}:`) && !details.url.startsWith("devtools:") });
  });
  protocol.handle(SCHEME, respond);
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate(app.isPackaged, { help: openHelp, about: showAbout })));
  const window = createWindow();
  mainWindow = window;
  if (options.firstRunCheck) {
    // Test run of the first-run flow without dialogs: the game folder comes from the command line.
    const { firstRunCheck } = await import("./firstRunCheck.ts");
    app.exit(await firstRunCheck(window, options.firstRunCheck, {
      check: checkGameFolder, status: setupStatus,
      checkPsp: options.firstRunPsp ? () => checkPspFolder(options.firstRunPsp!) : undefined,
    }));
  }
  if (options.selfCheck) app.exit(await selfCheck(window, options.selfCheck, levelDir, { packaged: app.isPackaged, menu: menuSummary() }));
});

// Closing the window while the levels are being extracted: ask the extractor to stop after the level in progress
// and wait for the run to end before leaving, because it writes the index files first (usually a second or two).
// One that does not stop in time is ended by force and the index files are rebuilt; the run, and so the wait, ends
// only after that. A child of this program is ended with it at once on Windows, so quitting before then would leave
// level files that nobody lists.
let leaving = false;
app.on("before-quit", (event) => {
  if (leaving || !job?.state.running) return;
  leaving = true;
  event.preventDefault();
  job.cancel(QUIT_HARD_STOP_MS);
  void job.finished(QUIT_MAX_WAIT_MS).then(() => app.quit());
});

app.on("window-all-closed", () => app.quit());
