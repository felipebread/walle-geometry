/** The first-run flow's work in the main process: where the level files go, the viewer's own settings, finding
 *  Python, checking a picked game folder and running the extractor. No Electron here, so tests run it in Node;
 *  desktop/main.ts adds the folder dialogs and answers the page's requests.
 *
 *  The page never runs anything itself: it asks the main process through `asobo-viewer://app/setup/...` requests, and
 *  the main process starts the Python extractor, which only reads the game folder and writes the level folder. */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const LEVEL_FOLDER_NAME = "levelData";

// ----------------------------------------------------------------------------- settings
/** The viewer's own settings (in Electron's user data folder, never in the level folder). */
export interface ViewerSettings {
  levelFolder?: string; // chosen when the default one could not be written
  gameFolder?: string;  // the WORLD folder (or game folder) picked last
  pspFolder?: string;   // the PSP build's folder (optional), picked last
}

export function readSettings(file: string): ViewerSettings {
  try {
    const value = JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
    if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
    const settings: ViewerSettings = {};
    const record = value as Record<string, unknown>;
    if (typeof record.levelFolder === "string" && record.levelFolder) settings.levelFolder = record.levelFolder;
    if (typeof record.gameFolder === "string" && record.gameFolder) settings.gameFolder = record.gameFolder;
    if (typeof record.pspFolder === "string" && record.pspFolder) settings.pspFolder = record.pspFolder;
    return settings;
  } catch {
    return {};
  }
}

export function writeSettings(file: string, settings: ViewerSettings): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(settings, null, 2) + "\n", "utf8");
}

// ----------------------------------------------------------------------------- the level folder
/** Which level folder to use: `--levels` when given, else the one chosen earlier, else `levelData` in the
 *  viewer's own root folder (next to the program; in a source checkout, the repository's configured folder). */
export function levelFolderFor(choice: { argument: string | null; saved?: string; defaultFolder: string }): string {
  if (choice.argument) return path.resolve(choice.argument);
  if (choice.saved) return path.resolve(choice.saved);
  return choice.defaultFolder;
}

/** True when the folder exists or can be made, and a file can be written in it. The test file has a new random name
 *  and is created only if no file has that name (so nothing is ever overwritten); only that file is removed again.
 *  Call it only for a folder that levelFolderProblem lets through (it may make the folder). */
export function isWritable(folder: string): boolean {
  try {
    fs.mkdirSync(folder, { recursive: true });
    const probe = path.join(folder, `.write-test-${randomBytes(8).toString("hex")}`);
    fs.closeSync(fs.openSync(probe, "wx"));
    fs.unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}

/** A path as the file system sees it (links followed where the path exists), for comparing two folders. */
function comparable(folder: string): string {
  let resolved = path.resolve(folder);
  try {
    resolved = fs.realpathSync.native(resolved);
  } catch {
    // not there (yet): compare it as written
  }
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

/** True when `inner` is `outer` or lies below it. */
export function isInside(inner: string, outer: string): boolean {
  const relative = path.relative(comparable(outer), comparable(inner));
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

const PACK_EXTENSIONS = [".dpc", ".dpp"]; // the PC's and the PSP's level packs

/** True when `folder` is a game's WORLD folder: so named, and holding level packs. */
function isWorldFolder(folder: string): boolean {
  if (path.basename(folder).toUpperCase() !== "WORLD") return false;
  try {
    return fs.readdirSync(folder).some((name) => PACK_EXTENSIONS.includes(path.extname(name).toLowerCase()));
  } catch {
    return false;
  }
}

/** The game folder that `folder` is in or is, recognised by its WORLD folder of level packs, or null. Each folder from
 *  `folder` up to the drive's root is looked at (only read): it is a WORLD folder, or it holds one. */
export function gameFolderAround(folder: string): string | null {
  for (let at = path.resolve(folder); ; at = path.dirname(at)) {
    if (isWorldFolder(at)) return path.dirname(at);
    let names: string[] = [];
    try {
      names = fs.readdirSync(at);
    } catch {
      // not there (yet), or not readable
    }
    if (names.some((name) => isWorldFolder(path.join(at, name)))) return at;
    if (path.dirname(at) === at) return null;
  }
}

/** Why the level files cannot go to `folder`, or null when they can. A game's folder is refused before anything is
 *  tried there (the viewer never writes into a game install, not even a test file); then the folder must be
 *  writable. `gameFolders`: the picked PC and PSP folders and the game folders around them, as far as known; a game
 *  folder that is not among them is recognised by its WORLD folder. */
export function levelFolderProblem(folder: string, gameFolders: readonly (string | null | undefined)[]): string | null {
  const game = gameFolders.find((outer): outer is string => !!outer && isInside(folder, outer)) ?? gameFolderAround(folder);
  if (game) {
    return `${folder} is inside the game's folder (${game}). The game is only read, never written to; ` +
      "pick another folder for the level files.";
  }
  if (!isWritable(folder)) {
    return `${folder} cannot be written to (for example, a program folder that needs administrator rights). ` +
      "Pick another folder for the level files.";
  }
  return null;
}

/** True when the folder holds the viewer's level files (their manifest). */
export function isLevelFolder(folder: string): boolean {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(folder, "manifest.json"), "utf8")) as unknown;
    return typeof manifest === "object" && manifest !== null && "walle_geo_manifest" in manifest;
  } catch {
    return false;
  }
}

function isEmptyFolder(folder: string): boolean {
  try {
    return fs.readdirSync(folder).length === 0;
  } catch {
    return false;
  }
}

/** Where the level files go when the person picks `picked` for them: the folder itself when it is empty or already
 *  holds level files; otherwise a folder of their own inside it (levelData), so the files of a general folder such as
 *  Documents are never mixed with them or replaced. `problem` when that inner folder holds something else too. */
export function levelFolderForPick(picked: string): { folder: string; problem: string | null } {
  if (isEmptyFolder(picked) || isLevelFolder(picked)) return { folder: picked, problem: null };
  const inner = path.join(picked, LEVEL_FOLDER_NAME);
  if (!fs.existsSync(inner) || isEmptyFolder(inner) || isLevelFolder(inner)) return { folder: inner, problem: null };
  return {
    folder: inner,
    problem: `${picked} already holds other files, and so does its ${LEVEL_FOLDER_NAME} folder. ` +
      "Pick an empty folder for the level files, or the one that holds them.",
  };
}

/** How many levels the folder's manifest lists (0 when there is no manifest or it cannot be read). */
export function extractedLevels(folder: string): number {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(folder, "manifest.json"), "utf8")) as { levels?: unknown };
    return manifest.levels && typeof manifest.levels === "object" ? Object.keys(manifest.levels).length : 0;
  } catch {
    return 0;
  }
}

// ----------------------------------------------------------------------------- Python
export interface PythonFound {
  ok: boolean;
  command: string[];     // e.g. ["py", "-3"]; empty when not found
  version: string | null; // e.g. "3.12.4"
  message: string | null; // for the user when not ok
}

export const MIN_PYTHON: readonly [number, number] = [3, 8];
const CANDIDATES: readonly string[][] = [["py", "-3"], ["python"], ["python3"]];
export const PYTHON_MISSING =
  "Python 3 is needed to extract the levels, and none was found. Install it from python.org (on Windows, tick " +
  "\"Add python.exe to PATH\" in the installer), then start the viewer again.";

/** The version in "Python 3.12.4" (what `python --version` prints), or null. */
export function parsePythonVersion(text: string): [number, number, number] | null {
  const match = /Python (\d+)\.(\d+)(?:\.(\d+))?/.exec(text);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)] : null;
}

/** The first Python 3 (at least MIN_PYTHON) that answers `--version`. `run` is replaceable for tests. */
export function findPython(
  run: (command: string, args: string[]) => string | null = runForText,
): PythonFound {
  let tooOld: string | null = null;
  for (const candidate of CANDIDATES) {
    const text = run(candidate[0], [...candidate.slice(1), "--version"]);
    const version = text ? parsePythonVersion(text) : null;
    if (!version) continue;
    const label = version.join(".");
    if (version[0] !== 3 || version[1] < MIN_PYTHON[1]) {
      tooOld ??= label;
      continue;
    }
    return { ok: true, command: candidate, version: label, message: null };
  }
  return {
    ok: false, command: [], version: tooOld,
    message: tooOld ? `Python ${tooOld} was found, but the extractor needs Python ${MIN_PYTHON.join(".")} or newer. ` +
      "Install a newer one from python.org, then start the viewer again." : PYTHON_MISSING,
  };
}

function runForText(command: string, args: string[]): string | null {
  try {
    const result = spawnSync(command, args, { encoding: "utf8", timeout: 10000, windowsHide: true });
    if (result.error || result.status !== 0) return null;
    return `${result.stdout ?? ""}${result.stderr ?? ""}`;
  } catch {
    return null;
  }
}

// ----------------------------------------------------------------------------- the extractor
/** What the extractor's `inspect` says about a picked folder (extractor/asobo_viewer/gamefolder.py). */
export interface GameFolder {
  ok: boolean;
  platform?: "pc" | "psp";
  problem: string | null;
  message: string | null;
  game_dir: string | null;
  packs: number;
  story: boolean;
  games?: string[]; // the games the packs belong to
}

/** Python's switches for the extractor. -I: nothing from the user's environment or the current folder is imported.
 *  -B: no `__pycache__` in the program's folder, where the uninstaller would leave it behind. */
const PYTHON_SWITCHES: readonly string[] = ["-I", "-B"];

/** Run the extractor once and return its standard output (`inspect` prints one line of JSON). */
export function runExtractor(python: PythonFound, extractorMain: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(python.command[0], [...python.command.slice(1), ...PYTHON_SWITCHES, extractorMain, ...args],
      { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => { out += chunk; });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => { err += chunk; });
    child.on("error", reject);
    child.on("close", () => (out.trim() ? resolve(out) : reject(new Error(err.trim() || "the extractor printed nothing"))));
  });
}

export async function inspectGameFolder(
  python: PythonFound, extractorMain: string, folder: string, platform: "pc" | "psp" = "pc",
): Promise<GameFolder> {
  try {
    const output = await runExtractor(python, extractorMain, ["inspect", "--game", folder, "--platform", platform]);
    const parsed = JSON.parse(output.trim().split("\n").pop()!) as GameFolder;
    return parsed;
  } catch (error) {
    return { ok: false, problem: "extractor", message: `The extractor could not check the folder: ${(error as Error).message}`,
      game_dir: null, packs: 0, story: false };
  }
}

/** One extraction run's state, as the page shows it. */
export interface JobState {
  running: boolean;
  total: number;        // levels to extract (0 until the extractor has started)
  done: number;         // levels finished, failed ones included
  current: string | null; // the level just finished
  failed: { name: string; error: string }[];
  story: boolean | null;  // whether mission and cutscene names could be read
  result: "ok" | "failed" | "cancelled" | null; // set when the run has ended
  message: string | null; // why it failed, for the user
}

export function emptyJob(): JobState {
  return { running: false, total: 0, done: 0, current: null, failed: [], story: null, result: null, message: null };
}

/** Apply one line of the extractor's JSON progress (`extract --progress json`) to the state. Lines that are not
 *  JSON events are ignored (they are kept for the message only when the run fails without saying why). */
export function applyProgressLine(state: JobState, line: string): JobState {
  let event: Record<string, unknown>;
  try {
    event = JSON.parse(line) as Record<string, unknown>;
  } catch {
    return state;
  }
  switch (event.event) {
    case "start":
      return { ...state, total: Number(event.levels) || 0, story: event.story === true };
    case "level": {
      const failed = event.ok === true ? state.failed
        : [...state.failed, { name: String(event.name), error: String(event.error ?? "unknown error") }];
      return { ...state, done: Number(event.index) || state.done + 1, total: Number(event.total) || state.total,
        current: String(event.name), failed };
    }
    case "done":
      return { ...state, running: false, result: event.cancelled === true ? "cancelled" : event.ok === true ? "ok" : "failed",
        message: event.ok === true ? null
          : event.index_error ? `The level list could not be written: ${String(event.index_error)}`
          : state.failed.length ? `${state.failed.length} level(s) could not be extracted.` : "The extraction did not finish." };
    case "error":
      return { ...state, running: false, result: "failed", message: String(event.message ?? "The extraction failed.") };
    default:
      return state;
  }
}

/** How long a polite stop request may take before the extractor is ended by force: one level takes a few seconds. */
export const HARD_STOP_AFTER_MS = 20000;

/** A running extraction: the Python extractor writing the level folder, its progress read line by line.
 *
 *  Stopping is a request: the extractor is started with `--watch-stdin`, so a line `cancel` on its input (or the
 *  input closing, because this program is gone) makes it stop after the level in progress and write the index files,
 *  so the levels done so far are kept and listed. Only when it does not answer in time is it ended by force, and
 *  then the index files are rebuilt from the level files (`extractor/main.py index`). */
export class ExtractionJob {
  state: JobState = { ...emptyJob(), running: true };
  private child: ChildProcess | null = null;
  private cancelled = false;
  private hardStop: NodeJS.Timeout | null = null;
  private hardStopDue = 0;
  private killedHard = false;
  private readonly hardStopAfterMs: number;

  /** `gameFolder` (PC) and `pspFolder` (PSP): at least one of them. */
  constructor(python: PythonFound, extractorMain: string, gameFolder: string | null, levelFolder: string,
    pspFolder: string | null = null, hardStopAfterMs: number = HARD_STOP_AFTER_MS) {
    this.hardStopAfterMs = hardStopAfterMs;
    const builds = [...(gameFolder ? ["--game", gameFolder] : []), ...(pspFolder ? ["--psp", pspFolder] : [])];
    const child = spawn(python.command[0], [...python.command.slice(1), ...PYTHON_SWITCHES, extractorMain, "extract",
      ...builds, "--out", levelFolder, "--progress", "json", "--watch-stdin"],
    { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    this.child = child;
    child.stdin!.on("error", () => { /* the extractor already ended: nothing to tell it */ });
    let pending = "";
    let errors = "";
    child.stdout!.setEncoding("utf8").on("data", (chunk: string) => {
      pending += chunk;
      const lines = pending.split(/\r?\n/);
      pending = lines.pop() ?? "";
      for (const line of lines) this.state = applyProgressLine(this.state, line);
    });
    child.stderr!.setEncoding("utf8").on("data", (chunk: string) => { errors = (errors + chunk).slice(-2000); });
    child.on("error", (error) => {
      this.state = { ...this.state, running: false, result: "failed", message: `The extractor could not be started: ${error.message}` };
    });
    child.on("close", (code) => {
      if (this.hardStop) clearTimeout(this.hardStop);
      this.hardStop = null;
      if (pending) this.state = applyProgressLine(this.state, pending);
      this.child = null;
      if (!this.state.running) return;
      // Ended without a "done" event: stopped by force, or crashed.
      const ended = () => {
        this.state = { ...this.state, running: false, result: this.cancelled ? "cancelled" : "failed",
          message: this.cancelled ? null : `The extractor stopped (exit code ${code ?? "none"}). ${errors.trim().split("\n").pop() ?? ""}`.trim() };
      };
      if (!this.killedHard) {
        ended();
        return;
      }
      // Ended by force: the levels written so far are on disk but not in the index files; list them first.
      runExtractor(python, extractorMain, ["index", "--out", levelFolder]).catch(() => "").then(ended, ended);
    });
  }

  /** Ask the extractor to stop after the level in progress (it writes the index files first). If it has not ended
   *  after `hardStopAfterMs`, it is ended by force and the index files are rebuilt; the run ends only after that. A
   *  later call can only bring that moment forward (closing the program waits less long than Cancel). */
  cancel(hardStopAfterMs: number = this.hardStopAfterMs): void {
    this.cancelled = true;
    const child = this.child;
    if (!child) return;
    try {
      child.stdin!.write("cancel\n");
    } catch {
      // the input is already closed: the extractor is stopping anyway
    }
    const due = Date.now() + hardStopAfterMs;
    if (this.hardStop && this.hardStopDue <= due) return;
    if (this.hardStop) clearTimeout(this.hardStop);
    this.hardStopDue = due;
    this.hardStop = setTimeout(() => this.killNow(), hardStopAfterMs);
  }

  /** Resolves when the run has ended, or after `milliseconds` (whichever is first). */
  async finished(milliseconds: number): Promise<void> {
    const end = Date.now() + milliseconds;
    while (this.state.running && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 50));
  }

  /** End the extractor by force (when it did not answer the request). */
  private killNow(): void {
    const child = this.child;
    if (!child) return;
    this.killedHard = true;
    // On Windows the `py` launcher starts python.exe as its own child; end the whole tree.
    if (process.platform === "win32" && child.pid) {
      spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
    } else {
      child.kill();
    }
  }
}
