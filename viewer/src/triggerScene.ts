/** The trigger zones of one level as three.js objects, and the legend that groups them.
 *  No DOM here, so tests run it in Node.
 *
 *  Each box is drawn as coloured edges (always on top, so zones inside walls stay visible) and a
 *  faint fill that the mouse can pick. A trigger without boxes (a mission object) is marked by a
 *  cube around its bounding sphere. */
import {
  Box3, BoxGeometry, Color, EdgesGeometry, Group, LineBasicMaterial, LineSegments, Matrix4, Mesh, MeshBasicMaterial,
  Quaternion, Vector3,
} from "three";
import type { LevelTrigger } from "./levelFormat.ts";

/** Legend order. Categories the extractor adds later sort after these, by name. */
export const CATEGORY_ORDER = [
  "Cutscene zone", "Cutscene object", "Mission zone", "Mission object", "Volume with properties", "Plain volume",
];
const SELECTED_COLOUR = 0xffffff;
const FILL_OPACITY = 0.12;

const unitCube = new BoxGeometry(1, 1, 1);
const unitEdges = new EdgesGeometry(unitCube);

export interface LegendEntry {
  label: string;
  triggers: number[]; // indices into the level's triggers
}

export interface LegendGroup {
  category: string;
  entries: LegendEntry[];
  count: number;
}

function categoryRank(category: string): number {
  const rank = CATEGORY_ORDER.indexOf(category);
  return rank < 0 ? CATEGORY_ORDER.length : rank;
}

/** Triggers grouped by category, then by label; both sorted, counts included. */
export function legend(triggers: readonly LevelTrigger[]): LegendGroup[] {
  const groups = new Map<string, Map<string, number[]>>();
  triggers.forEach((trigger, index) => {
    const entries = groups.get(trigger.category) ?? new Map<string, number[]>();
    groups.set(trigger.category, entries);
    const list = entries.get(trigger.label) ?? [];
    entries.set(trigger.label, list);
    list.push(index);
  });
  return [...groups.entries()]
    .sort(([a], [b]) => categoryRank(a) - categoryRank(b) || a.localeCompare(b))
    .map(([category, entries]) => ({
      category,
      count: [...entries.values()].reduce((sum, list) => sum + list.length, 0),
      entries: [...entries.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([label, list]) => ({ label, triggers: list })),
    }));
}

/** Everything the filter looks at, in one lower-case text: label, category, mission, what completing
 *  it causes, each cutscene or movie (name, key, kind, the route advice, and the words `noskip` or
 *  `skippable`), the words `required` or `optional`, and the property text. */
const searchTexts = new WeakMap<LevelTrigger, string>(); // the legend asks again on every keystroke

function searchText(trigger: LevelTrigger): string {
  let text = searchTexts.get(trigger);
  if (text === undefined) {
    const flags = [trigger.required === true ? "required" : trigger.required === false ? "optional" : ""];
    for (const scene of trigger.scenes) {
      flags.push(scene.scene, scene.key, scene.kind, scene.avoid, scene.noskip === true ? "noskip" : scene.noskip === false ? "skippable" : "");
    }
    text = [trigger.label, trigger.category,
      trigger.mission ?? "", trigger.mission_title ?? "", ...(trigger.effects ?? []), ...flags, ...trigger.properties]
      .join("\n").toLowerCase();
    searchTexts.set(trigger, text);
  }
  return text;
}

/** Whether a trigger matches the filter text. Words separated by spaces must all appear; commas
 *  separate alternatives, so `CO_P_01, SWITCH4` shows either and `noskip required` shows only
 *  triggers with both. Case is ignored. An empty filter matches everything. */
export function matches(trigger: LevelTrigger, filter: string): boolean {
  const alternatives = filter.toLowerCase().split(",").map((part) => part.split(/\s+/).filter(Boolean)).filter((words) => words.length > 0);
  if (alternatives.length === 0) return true;
  const text = searchText(trigger);
  return alternatives.some((words) => words.every((word) => text.includes(word)));
}

/** The legend entries that the filter shows: those with at least one trigger matching it. Show all and Hide all
 *  change these and no others. */
export function entriesShown(groups: readonly LegendGroup[], triggers: readonly LevelTrigger[], filter: string):
  { category: string; label: string }[] {
  return groups.flatMap((group) => group.entries
    .filter((entry) => entry.triggers.some((index) => matches(triggers[index], filter)))
    .map((entry) => ({ category: group.category, label: entry.label })));
}

/** The trigger with this label (case ignored): the first one, and how many carry the label. */
export function findTrigger(triggers: readonly LevelTrigger[], label: string): { index: number; count: number } | null {
  const wanted = label.toUpperCase();
  let index = -1;
  let count = 0;
  triggers.forEach((trigger, at) => {
    if (trigger.label.toUpperCase() !== wanted) return;
    if (index < 0) index = at;
    count++;
  });
  return index < 0 ? null : { index, count };
}

/** A stable, well-spread colour per legend label. */
export function colourFor(label: string): number {
  let hash = 0;
  for (let i = 0; i < label.length; i++) hash = (Math.imul(hash, 31) + label.charCodeAt(i)) | 0;
  const hue = ((hash >>> 0) % 360) / 360;
  return new Color().setHSL(hue, 0.85, 0.6).getHex();
}

/** A marker cube for a trigger without boxes: around its sphere, at least half a unit wide (radius 0 = a point). */
function sphereMatrix(sphere: number[]): Matrix4 {
  const size = Math.max(2 * Math.max(sphere[3], 0), 0.5);
  return new Matrix4().compose(new Vector3(sphere[0], sphere[1], sphere[2]), new Quaternion(), new Vector3(size, size, size));
}

interface Part {
  lines: LineSegments[];
  fills: Mesh[];
  bounds: Box3;
  colour: number;
}

export class TriggerScene {
  readonly root = new Group();
  readonly triggers: readonly LevelTrigger[];
  private readonly parts: Part[] = [];
  private readonly visible: boolean[];
  private readonly lineMaterials = new Map<number, LineBasicMaterial>();
  private readonly fillMaterials = new Map<number, MeshBasicMaterial>();
  private selected: number | null = null;

  constructor(triggers: readonly LevelTrigger[]) {
    this.triggers = triggers;
    this.visible = triggers.map(() => true);
    const box = new Box3();
    triggers.forEach((trigger, index) => {
      const colour = colourFor(trigger.label);
      const matrices = trigger.boxes
        ? trigger.boxes.map((values) => new Matrix4().fromArray(values)) // row-vector values = column-major array
        : [sphereMatrix(trigger.sphere!)];
      const part: Part = { lines: [], fills: [], bounds: new Box3(), colour };
      for (const matrix of matrices) {
        const lines = new LineSegments(unitEdges, this.lineMaterial(colour));
        const fill = new Mesh(unitCube, this.fillMaterial(colour));
        for (const object of [lines, fill]) {
          object.matrixAutoUpdate = false;
          object.matrix.copy(matrix);
          object.userData.trigger = index;
          this.root.add(object);
        }
        lines.renderOrder = 10;
        part.lines.push(lines);
        part.fills.push(fill);
        part.bounds.union(box.setFromCenterAndSize(new Vector3(), new Vector3(1, 1, 1)).applyMatrix4(matrix));
      }
      this.parts.push(part);
    });
    this.root.updateMatrixWorld(true);
  }

  private lineMaterial(colour: number): LineBasicMaterial {
    let material = this.lineMaterials.get(colour);
    if (!material) {
      material = new LineBasicMaterial({ color: colour, depthTest: false, transparent: true });
      this.lineMaterials.set(colour, material);
    }
    return material;
  }

  private fillMaterial(colour: number): MeshBasicMaterial {
    let material = this.fillMaterials.get(colour);
    if (!material) {
      material = new MeshBasicMaterial({ color: colour, transparent: true, opacity: FILL_OPACITY, depthWrite: false });
      this.fillMaterials.set(colour, material);
    }
    return material;
  }

  isVisible(index: number): boolean {
    return this.visible[index];
  }

  setVisible(index: number, visible: boolean): void {
    this.visible[index] = visible;
    for (const object of [...this.parts[index].lines, ...this.parts[index].fills]) object.visible = visible;
  }

  /** Highlight one trigger (white edges), or none. */
  select(index: number | null): void {
    if (this.selected !== null) {
      const part = this.parts[this.selected];
      for (const lines of part.lines) lines.material = this.lineMaterial(part.colour);
    }
    this.selected = index;
    if (index !== null) for (const lines of this.parts[index].lines) lines.material = this.lineMaterial(SELECTED_COLOUR);
  }

  get selection(): number | null {
    return this.selected;
  }

  /** The objects the mouse may pick: fills of visible triggers. */
  pickable(): Mesh[] {
    return this.parts.flatMap((part, index) => (this.visible[index] ? part.fills : []));
  }

  /** The box around the given triggers (all when none are given). Empty when there are none. */
  bounds(indices?: readonly number[]): Box3 {
    const result = new Box3();
    for (const index of indices ?? this.parts.keys()) result.union(this.parts[index].bounds);
    return result;
  }

  colour(index: number): number {
    return this.parts[index].colour;
  }

  dispose(): void {
    for (const material of [...this.lineMaterials.values(), ...this.fillMaterials.values()]) material.dispose();
    this.root.clear();
  }
}

/** Centre and size of a trigger's first box (or its sphere marker), for the details panel. */
export function describeShape(trigger: LevelTrigger): { centre: number[]; size: number[] } {
  if (!trigger.boxes) {
    const [x, y, z, radius] = trigger.sphere!;
    const r = Math.max(radius, 0);
    return { centre: [x, y, z], size: [2 * r, 2 * r, 2 * r] };
  }
  const m = trigger.boxes[0];
  const length = (a: number, b: number, c: number) => Math.hypot(a, b, c);
  return { centre: [m[12], m[13], m[14]], size: [length(m[0], m[1], m[2]), length(m[4], m[5], m[6]), length(m[8], m[9], m[10])] };
}
