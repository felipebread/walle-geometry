/** The extractor's output folder as the repository's local.config.json names it: `output_dir`,
 *  or `levelData`, relative to the repository root. Used by the development server and by the
 *  desktop app when it runs from the repository rather than from a packaged build. */
import fs from "node:fs";
import path from "node:path";

export function levelDataFolder(repoRoot: string): string {
  let output = "levelData";
  try {
    const text = fs.readFileSync(path.join(repoRoot, "local.config.json"), "utf8").replace(/^﻿/, "");
    const settings = JSON.parse(text) as { output_dir?: unknown };
    if (typeof settings.output_dir === "string" && settings.output_dir) output = settings.output_dir;
  } catch {
    // no settings file: use the default folder
  }
  return path.resolve(repoRoot, output);
}
