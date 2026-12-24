/** Where level files come from: the level folder the app was opened with (asobo-viewer://app/levelData/), or files picked on this computer.
 *  Either way the files stay on this computer. */

export interface LevelEntry {
  name: string;
  /** In-game titles of the levels in this pack, when the manifest names them. */
  titles?: string[];
  /** The game the level is from, when the manifest names it. */
  game?: string;
  /** Story position from the manifest; entries without one sort after those with one. */
  order?: number;
  /** The game build the level came from; PSP levels are listed with `.PSP` at the end. */
  platform?: "pc" | "psp";
  /** The text of the level file. */
  load(): Promise<string>;
}

const INDEX_FILES = new Set(["manifest.json", "coverage.json"]);

interface Manifest {
  walle_geo_manifest: number;
  levels: Record<string, { file: string; titles?: unknown; order?: unknown; platform?: unknown; game?: unknown }>;
}

/** Levels listed by `levelData/manifest.json` of the app's level folder. Empty when there is none. */
export async function serverLevels(base = "levelData/"): Promise<LevelEntry[]> {
  let manifest: Manifest;
  try {
    const response = await fetch(base + "manifest.json", { cache: "no-store" });
    if (!response.ok) return [];
    manifest = (await response.json()) as Manifest;
  } catch {
    return []; // opened from disk, or no server: local files remain available
  }
  if (manifest?.walle_geo_manifest !== 1 || typeof manifest.levels !== "object" || manifest.levels === null) return [];
  return Object.keys(manifest.levels).sort().map((name) => ({
    name,
    titles: titleList(manifest.levels[name].titles),
    game: typeof manifest.levels[name].game === "string" ? manifest.levels[name].game as string : undefined,
    order: typeof manifest.levels[name].order === "number" ? manifest.levels[name].order as number : undefined,
    platform: manifest.levels[name].platform === "psp" ? "psp" : undefined,
    async load() {
      const response = await fetch(base + encodeURIComponent(manifest.levels[name].file), { cache: "no-store" });
      if (!response.ok) throw new Error(`The level file for ${name} could not be read (HTTP ${response.status}).`);
      return response.text();
    },
  }));
}

function titleList(value: unknown): string[] | undefined {
  return Array.isArray(value) && value.every((title) => typeof title === "string") && value.length > 0 ? value : undefined;
}

/** The text of the level list: "Work Day / Restoring Order (CO_PLANT)", or the pack name alone. */
export function entryText(entry: LevelEntry): string {
  return entry.titles?.length ? `${entry.titles.join(" / ")} (${entry.name})` : entry.name;
}

/** Story order first (as the manifest gives it), then the remaining packs by name. */
export function sortEntries(entries: LevelEntry[]): LevelEntry[] {
  return [...entries].sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || a.name.localeCompare(b.name));
}

/** The entry of a name, with or without the game's suffix: CO_PLANT finds CO_PLANT.WALLE, CO_PLANT.PSP finds
 *  CO_PLANT.WALLE.PSP. */
export function findEntry(entries: readonly LevelEntry[], wanted: string | undefined): LevelEntry | undefined {
  return entries.find((entry) => entry.name === wanted) ??
    entries.find((entry) => entry.name.replace(/\.(?!PSP$)\w+/, "") === wanted);
}

/** The sorted entries by game, for a list with a heading per game. One group without a heading when all are from one
 *  game or none says which. */
export function groupEntries(entries: LevelEntry[]): { game: string | null; entries: LevelEntry[] }[] {
  const groups = new Map<string | null, LevelEntry[]>();
  for (const entry of entries) {
    const game = entry.game ?? null;
    groups.set(game, [...(groups.get(game) ?? []), entry]);
  }
  if (groups.size < 2) return [{ game: null, entries }];
  return [...groups].map(([game, found]) => ({ game, entries: found }));
}

/** Levels among files picked by the user (one file, several, or a whole output folder). From a
 *  folder only the files directly in it count: a subfolder may hold older copies of the same levels. */
export function localLevels(files: Iterable<File>): LevelEntry[] {
  const entries = new Map<string, LevelEntry>();
  for (const file of files) {
    const lower = file.name.toLowerCase();
    if (!lower.endsWith(".json") || INDEX_FILES.has(lower)) continue;
    if (file.webkitRelativePath.split("/").length > 2) continue; // "folder/sub/NAME.json"
    const name = file.name.slice(0, -".json".length);
    entries.set(name, { name, platform: /\.psp$/i.test(name) ? "psp" : undefined, load: () => file.text() });
  }
  return [...entries.values()].sort((a, b) => a.name.localeCompare(b.name));
}
