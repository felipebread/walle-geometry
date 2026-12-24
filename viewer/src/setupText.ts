/** What the first-run screen shows, from the desktop app's `setup/status` answer (desktop/main.ts). No DOM here,
 *  so tests run it in Node. */

export interface SetupJob {
  running: boolean;
  total: number;
  done: number;
  current: string | null;
  failed: { name: string; error: string }[];
  story: boolean | null;
  result: "ok" | "failed" | "cancelled" | null;
  message: string | null;
}

/** What the extractor said about a picked folder (extractor gamefolder.py). */
export interface SetupFolder {
  ok: boolean;
  message: string | null;
  packs: number;
  story: boolean;
  games?: string[]; // the games its packs belong to
}

function packsText(folder: SetupFolder): string {
  return `${folder.games?.length ? `${folder.games.join(", ")}, ` : ""}${folder.packs} level packs`;
}

export interface SetupStatus {
  python: { ok: boolean; version: string | null; message: string | null };
  levelFolder: string;
  levelFolderChosen: boolean;
  writable: boolean;
  levelFolderProblem?: string | null; // why the level files cannot go to levelFolder (null when they can)
  levels: number;
  gameFolder: string | null;   // the PC game folder in use (the last good pick)
  gameChecked?: string | null; // the folder `game` is the check of: the last one picked, good or not
  game: SetupFolder | null;
  pspFolder?: string | null; // the PSP build's folder, optional
  pspChecked?: string | null;
  psp?: SetupFolder | null;
  job: SetupJob;
}

export interface SetupFact {
  term: string;
  value: string;
  problem?: boolean;
}

export interface SetupView {
  facts: SetupFact[];
  canExtract: boolean;
  extractLabel: string;
  running: boolean;
  progress: { value: number; max: number; text: string } | null;
  message: string | null;      // the last run's outcome, or why extracting cannot start
  failed: string[];            // "NAME: reason" per level that could not be extracted
  canClose: boolean;           // there are levels to look at
}

export function isSetupStatus(value: unknown): value is SetupStatus {
  const status = value as SetupStatus | null;
  return typeof status === "object" && status !== null && typeof status.levelFolder === "string" &&
    typeof status.python === "object" && status.python !== null && typeof status.job === "object" && status.job !== null;
}

export function describeSetup(status: SetupStatus): SetupView {
  const { python, game, job } = status;
  const facts: SetupFact[] = [
    python.ok ? { term: "Python", value: `Python ${python.version} (it runs the extractor)` }
      : { term: "Python", value: python.message ?? "Python was not found.", problem: true },
  ];
  const pspChosen = !!status.pspFolder;
  if (game && !game.ok) {
    // The folder that was just picked and refused, by its own name (the saved one may be another, or none).
    const picked = status.gameChecked ?? status.gameFolder ?? "That folder";
    const rest = !status.gameFolder && pspChosen ? " Only PSP levels will be extracted." : "";
    facts.push({ term: "Game", value: `${picked}: ${game.message ?? "cannot be used."}${rest}`, problem: true });
  } else if (!status.gameFolder) {
    facts.push(pspChosen ? { term: "Game", value: "None: only PSP levels will be extracted." }
      : { term: "Game", value: "Not chosen yet." });
  } else {
    const details = game ? packsText(game) : "not checked yet";
    facts.push({ term: "Game", value: `${status.gameFolder} (${details})` });
    if (game && !game.story) {
      facts.push({ term: "Note", value: "No story scripts found: mission and cutscene names will be missing.", problem: true });
    }
  }
  const psp = status.psp ?? null;
  if (psp && !psp.ok) {
    facts.push({ term: "PSP", value: `${status.pspChecked ?? status.pspFolder ?? "That folder"}: ${psp.message ?? "cannot be used."}`,
      problem: true });
  } else if (pspChosen) {
    facts.push({ term: "PSP", value: `${status.pspFolder} (${psp ? packsText(psp) : "not checked yet"})` });
  } else {
    facts.push({ term: "PSP", value: "Optional." });
  }
  facts.push(status.writable
    ? { term: "Level files", value: `${status.levelFolder}${status.levels ? ` (${status.levels} levels there now)` : ""}` }
    : { term: "Level files", value: status.levelFolderProblem ?? `${status.levelFolder} cannot be written to (for example, ` +
      "a program folder that needs administrator rights). Pick another folder for the level files.", problem: true });

  const pcReady = !status.gameFolder || game === null || game.ok;
  const pspReady = !pspChosen || !status.psp || status.psp.ok;
  const ready = python.ok && (!!status.gameFolder || pspChosen) && pcReady && pspReady && status.writable;
  let message: string | null = null;
  if (job.result === "ok") message = `Done: ${job.done} level${job.done === 1 ? "" : "s"} extracted.`;
  else if (job.result === "cancelled") message = "Cancelled. The levels extracted so far are kept.";
  else if (job.result === "failed") message = job.message ?? "The extraction failed.";
  const progress = job.running || job.result
    ? {
        value: job.done, max: Math.max(job.total, 1),
        text: job.running
          ? job.total ? `Extracting: ${job.done} of ${job.total}${job.current ? ` (last: ${job.current})` : ""}` : "Starting the extractor…"
          : `${job.done} of ${job.total} levels`,
      }
    : null;
  return {
    facts,
    canExtract: ready && !job.running,
    extractLabel: status.levels > 0 || job.result === "ok" ? "Extract again" : "Extract levels",
    running: job.running,
    progress,
    message,
    failed: job.failed.map((item) => `${item.name}: ${item.error}`),
    canClose: status.levels > 0 && !job.running,
  };
}

/** A level file of another schema means the files are from another version of the viewer. */
export function isOtherSchema(message: string): boolean {
  return /uses schema \d+; this viewer reads schema \d+/.test(message);
}
