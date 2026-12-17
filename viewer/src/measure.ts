/** Numbers for the coordinate readout and the distance measure. No DOM here, so it runs in tests.
 *  Game units throughout; Y is up. */

export type Point = readonly [number, number, number];

export interface Measurement {
  distance: number;   // straight line
  ground: number;     // along the ground plane (X and Z only)
  rise: number;       // Y of the second point minus Y of the first: positive is up
  slope: number;      // degrees above the ground plane, -90 to 90; 0 for two equal points
  delta: Point;       // second minus first
}

/** What firstShownHit needs of a raycaster's hit (three.js's Intersection). */
export interface RayHit {
  object: object;
  face?: { materialIndex: number } | null;
  index?: number; // a line hit: the position of its segment's first vertex
}

/** The id of the level node a hit belongs to, or null. A mesh is named for its node; a merged line object (the
 *  collision shapes) carries a table with one node id per segment, and the hit's index says which segment was hit. */
export function nodeOfHit(hit: RayHit): string | null {
  const object = hit.object as { name?: string; userData?: { segmentNodes?: readonly string[] } };
  if (object.name) return object.name;
  const table = object.userData?.segmentNodes;
  return table && hit.index !== undefined ? table[Math.floor(hit.index / 2)] ?? null : null;
}

/** The first of a raycaster's hits (nearest first) whose material is shown, or null. three.js's raycaster also hits
 *  meshes whose material is hidden, and the panel hides a collision kind by hiding its material; of a mesh with
 *  several materials, the material of the face that was hit counts. */
export function firstShownHit<T extends RayHit>(hits: readonly T[]): T | null {
  for (const hit of hits) {
    const material = (hit.object as { material?: unknown }).material;
    const used = Array.isArray(material) ? material[hit.face?.materialIndex ?? 0] : material;
    if ((used as { visible?: boolean } | undefined)?.visible !== false) return hit;
  }
  return null;
}

export function measure(from: Point, to: Point): Measurement {
  const delta: Point = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
  const ground = Math.hypot(delta[0], delta[2]);
  const distance = Math.hypot(ground, delta[1]);
  const slope = distance === 0 ? 0 : (Math.atan2(delta[1], ground) * 180) / Math.PI;
  return { distance, ground, rise: delta[1], slope, delta };
}

/** A number to `digits` decimals, without a "-0" for tiny negatives. */
export function fixed(value: number, digits = 2): string {
  const text = value.toFixed(digits);
  return /^-0(\.0*)?$/.test(text) ? text.slice(1) : text;
}

export function formatPoint(point: Point, digits = 2): string {
  return point.map((value) => fixed(value, digits)).join(", ");
}

/** The lines the measure box shows. */
export function describeMeasurement(from: Point, to: Point): string[] {
  const m = measure(from, to);
  return [
    `From ${formatPoint(from)}`,
    `To ${formatPoint(to)}`,
    `Distance ${fixed(m.distance)}`,
    `Along the ground ${fixed(m.ground)}; height ${m.rise >= 0 ? "+" : ""}${fixed(m.rise)}; slope ${fixed(m.slope, 1)}°`,
  ];
}
