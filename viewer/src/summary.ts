/** The words shown in the panel about a level. Kept apart from the page so they can be tested. */
import { ALWAYS_SKIPPABLE, FIRST_GAME, type Coverage, type Level, type LevelTrigger } from "./levelFormat.ts";
import type { SceneStats } from "./levelScene.ts";

function count(value: number): string {
  return value.toLocaleString("en-US");
}

/** The status lines under the level list. */
export function describeLevel(level: Level, stats: SceneStats): string {
  const coverage = level.coverage;
  const game = level.game ?? FIRST_GAME;
  const lines = [
    level.titles?.length ? `Level: ${level.titles.join(" / ")} (${level.level})` : `Level: ${level.level}`,
    `Game: ${game} (${level.platform === "psp" ? "PSP" : "PC"})` + (game === FIRST_GAME ? "" : " (Experimental)"),
    `Geometry: ${count(stats.meshes)} meshes placed ${count(stats.placements)} times ` +
      `(${count(stats.vertices)} verts / ${count(stats.triangles)} triangles` +
      (stats.surfaceTriangles ? `, of these ${count(stats.surfaceTriangles)} in surfaces)` : ")"),
    `Drawn: ${count(coverage.nodes_drawn)} of ${count(coverage.nodes)} nodes`,
    `Trigger zones: ${count(level.triggers.length)}; splines ${count(level.splines.length)}; ` +
      `lights and effects ${count(level.markers.length)}`,
  ];
  if (stats.skyPlacements) {
    lines.push(`Sky: ${count(stats.skyPlacements)} placements (hidden unless "Show sky" is ticked; ` +
      "the game draws them around the camera)");
  }
  if (stats.textures) {
    lines.push(`Textures: ${count(stats.textures)} (${stats.compressedTextures
      ? "used as stored, compressed" : "decoded: this graphics card does not take the game's compressed format"})`);
  }
  const collision = coverage.collision;
  if (collision) {
    lines.push(`Collision: ${count(collision.mesh_triangles ?? 0)} mesh triangles; ` +
      `${count(collision.surface_patches ?? 0)} surface patches; ${count(collision.shapes ?? 0)} spheres and boxes`);
  }
  const problems = Object.entries(coverage.problems ?? {});
  if (problems.length > 0) {
    lines.push(`Extraction notes: ${problems.map(([name, value]) => `${name} ${count(value)}`).join(", ")}`);
  }
  return lines.join("\n");
}

/** One line per kind of object the level file does not draw yet, largest first. */
export function notDrawnYet(coverage: Coverage): string[] {
  return Object.entries(coverage.by_class ?? {})
    .map(([label, row]) => ({ label, missing: row.nodes - row.drawn }))
    .filter((row) => row.missing > 0 && !row.label.startsWith("(no object"))
    .sort((a, b) => b.missing - a.missing || a.label.localeCompare(b.label))
    .map((row) => `${row.label}: ${count(row.missing)} nodes`);
}

export interface DetailRow {
  term: string;
  value: string;
  warn?: boolean;  // shown highlighted (a cutscene that cannot be skipped)
}

function round(values: number[]): string {
  return values.map((value) => (Math.abs(value) < 0.05 ? "0" : value.toFixed(1))).join(", ");
}

/** The details panel for one trigger: what it is, what it plays, and where it is. */
export function describeTrigger(trigger: LevelTrigger, shape: { centre: number[]; size: number[] },
  platform: "pc" | "psp" = "pc", game: string = FIRST_GAME): DetailRow[] {
  const known = game === FIRST_GAME; // whether the rules for skipping were tried in the game
  const rows: DetailRow[] = [{ term: "Kind", value: trigger.category }];
  if (trigger.mission_title) rows.push({ term: "Title", value: trigger.mission_title });
  if (trigger.mission) {
    const role = trigger.required === true ? "required (story chain or level unlock)"
      : trigger.required === false ? "optional in the unlock graph (it may still be needed physically)" : "role unknown";
    rows.push({ term: "Mission", value: `${trigger.mission}: ${role}` });
  }
  if (trigger.effects?.length) rows.push({ term: "Completing it", value: trigger.effects.join("; ") });
  for (const scene of trigger.scenes) {
    const movie = scene.kind === "movie";
    // A movie's skip flag is not in the scripts; on PC a movie cannot be skipped the first time it plays.
    const skip = ALWAYS_SKIPPABLE.includes(game) ? "Always skippable" : movie && !known ? "Skip rule unknown" : movie ? (platform === "psp" ? "Movie: the first-play lock was checked on PC, not on PSP"
        : "Movie: locked on a first play (PC)")
      : scene.noskip === true ? "NOSKIP: cannot be skipped"
      : scene.noskip === false ? (platform === "psp" || !known ? "not marked NOSKIP" : "skippable after a first viewing")
      : "skip flag unknown";
    const advice = scene.avoid ? ` ${scene.avoid[0].toUpperCase()}${scene.avoid.slice(1)}.` : "";
    rows.push({ term: `${movie ? "Movie" : "Cutscene"} ${scene.scene}`, value: `Plays ${scene.when}. ${skip}.${advice}`,
      warn: !movie && scene.noskip === true });
  }
  const boxes = trigger.boxes?.length ?? 0;
  const point = !boxes && (trigger.sphere?.[3] ?? 0) <= 0;
  rows.push({ term: boxes ? (boxes > 1 ? `Box 1 of ${boxes}` : "Box") : point ? "Marker (the node's position)" : "Marker (bounding sphere)",
    value: point ? `centre ${round(shape.centre)}` : `centre ${round(shape.centre)}; size ${round(shape.size)}` });
  if (known && boxes === 1 && shape.size.every((side) => Math.abs(side - 1) < 0.01)) {
    rows.push({ term: "Note", value: "A unit-size box (1 x 1 x 1). Many mission zones are this size, smaller than " +
      "WALL-E himself. The game tests a sphere against a volume's box, so a zone reaches the box plus that sphere's " +
      "radius; the radius used for mission zones is not known." });
  }
  rows.push({ term: "Node", value: trigger.id });
  if (trigger.properties.length) rows.push({ term: "Properties", value: trigger.properties.join("\n") });
  return rows;
}
