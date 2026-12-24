/** The level file written by the extractor, schema 8: its fields, and the checks a file passes before it is drawn. */

export const MARKER_KEY = "walle_geo_level";
export const SCHEMA_VERSION = 8;

export interface PackedArray {
  type: "f32" | "u16" | "u8";
  count: number;
  data: string; // base64 of little-endian values
}

export interface LevelVertexBuffer {
  count: number;
  stride: number;
  positions: PackedArray;
  normals?: PackedArray;
  uvs?: PackedArray;       // f32 x 2: diffuse texture coordinates, (0, 0) at the image's top left
  colours?: PackedArray;   // u8 x 3: vertex colours R, G, B; absent when all are white (Up, Toy Story 3)
  skinned?: boolean;
}

export interface LevelIndexBuffer {
  count: number;
  indices: PackedArray;
}

export interface LevelGroup {
  vb: number;
  ib: number;
  first_index: number;
  index_count: number;
  material: number; // index into Level.materials, or -1
  mask?: number | null; // surfaces only: the collision mask of the patches' material; null when unknown
}

/** A mesh's collision triangles, in the mesh's own space (placed with the node's matrix). */
export interface LevelCollision {
  positions: PackedArray;  // f32 x 3
  indices: PackedArray;    // u16, triangles
  groups: { first_index: number; index_count: number; mask: number | null }[];
}

/** A collision sphere or box of a mesh or LOD, in world space. */
export interface LevelCollisionShape {
  node: number;
  from: string;            // Mesh_Z or Lod_Z
  kind: "box" | "sphere";
  mask: number;
  box?: number[];          // world matrix of the unit cube [-0.5, 0.5]^3
  sphere?: number[];       // world centre x, y, z and radius
}

export interface LevelMesh {
  id: string;
  visible: boolean;
  sphere: number[];
  vertex_buffers: LevelVertexBuffer[];
  index_buffers: LevelIndexBuffer[];
  groups: LevelGroup[];
  collision?: LevelCollision;
  kind?: "surface";       // triangles made from a patch surface (Surface_Z); otherwise a mesh
}

export interface LevelMaterial {
  id: string;
  diffuse?: number[];
  emission?: number[];     // R, G, B: light the material gives off itself; absent when black
  bitmap?: string | null;
  flags?: number;          // render flags: 0x20 transparent, 0x40 alpha test, 0x1000 additive (inferred)
  texture?: number;        // index into Level.bitmaps
  uv_transform?: number[]; // m00, m01, m10, m11, u, v: (u', v') = (u, v) x M + offset; absent for identity
}

/** A diffuse texture: DXT data as the game stores it, or 8-bit RGBA. Rows run from the top. */
export interface LevelBitmap {
  id: string;
  width: number;
  height: number;
  format: "dxt1" | "dxt5" | "rgba8";
  transparency: "opaque" | "cutout" | "blend"; // no alpha, one-bit alpha (alpha test), full alpha (blended)
  levels: number[][];      // per mip level: width, height, offset and size in `data`
  data: PackedArray;       // u8
}

export interface LevelNode {
  id: string;
  parent: number;
  class: string | null;
  object: string | null;
  mesh?: number;
  parts?: number[];       // more meshes at the same node (the parts of a skinned object)
  world: number[]; // 16 numbers, row vectors, translation in elements 12 to 14
  sky?: boolean;          // part of the level's sky (Warp_Z); the game draws it around the camera
}

export interface LevelSpline {
  node: number;
  id: string;
  points: number[];       // world positions, x y z per point
}

export interface LevelMarker {
  node: number;
  id: string;
  kind: string;           // Light, Omni, HFog, Particles, Flare, RotShape
  position: number[];     // world x, y, z
}

export interface TriggerScene {
  key: string;            // e.g. RTCBEFOREMENUWIN, PLAYRTC, MPEGLAST
  scene: string;          // cutscene or movie name, e.g. CO_P_01
  kind: "cutscene" | "movie";
  when: string;           // the key in words
  noskip: boolean | null; // null: not registered in Rtc.tsc, or registered both ways; false in a game of ALWAYS_SKIPPABLE
  avoid: string;          // how a route relates to it, in words
}

export interface LevelTrigger {
  node: number;           // index into Level.nodes
  id: string;
  category: string;       // legend group
  label: string;          // legend entry: first cutscene, else mission, else the category
  mission: string | null;
  mission_title?: string; // the mission's title in the game, where it has one
  required: boolean | null; // in the unlock graph; null: unknown or no mission
  scenes: TriggerScene[];
  effects?: string[];     // what completing the mission causes (an ability, the end of a chapter or of the story)
  properties: string[];   // the property text, one line each
  boxes?: number[][];     // world matrices of unit cubes [-0.5, 0.5]^3, 16 numbers each
  sphere?: number[];      // instead of boxes: centre x, y, z and radius; radius 0 = the node's position
}

export interface Coverage {
  nodes: number;
  nodes_drawn: number;
  nodes_invisible: number;
  by_class: Record<string, { nodes: number; drawn: number }>;
  meshes_in_pack: number;
  meshes_written: number;
  vertices: number;
  triangles: number;
  triangles_invisible: number;
  objects_in_pack: number;
  triggers?: number;
  trigger_boxes?: number;
  sky_nodes?: number;
  collision?: Record<string, number>;
  textures?: Record<string, number>;
  problems: Record<string, number>;
}

/** The game of a level file that names none, and the one the viewer was made for: its notes on
 *  skipping cutscenes and on collision describe it, and the other games are marked experimental. */
export const FIRST_GAME = "WALL-E";

/** The games in which every cutscene and movie can always be skipped. */
export const ALWAYS_SKIPPABLE: readonly string[] = ["Ratatouille"];

export interface Level {
  walle_geo_level: number;
  level: string;
  platform?: "pc" | "psp";  // the build the level came from; files written before the PSP support have none (PC)
  game?: string;          // the game's name; files written before other games were supported have none (WALL-E)
  titles?: string[];      // in-game titles of the levels this pack holds
  source: { pack_sha256: string; pack_version: string; extractor: string };
  coverage: Coverage;
  materials: LevelMaterial[];
  bitmaps: LevelBitmap[];
  meshes: LevelMesh[];
  nodes: LevelNode[];
  triggers: LevelTrigger[];
  splines: LevelSpline[];
  markers: LevelMarker[];
  collision_shapes: LevelCollisionShape[];
}

/** The file is not a level file this viewer can show. The message is meant for the user. */
export class LevelFormatError extends Error {}

function fail(message: string): never {
  throw new LevelFormatError(message);
}

/** Parse a level file and check the parts the viewer relies on, so a bad file fails here with a
 *  clear message and not later inside the renderer. */
export function parseLevel(text: string): Level {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    fail("This file is not valid JSON.");
  }
  if (typeof value !== "object" || value === null || !(MARKER_KEY in value)) {
    fail("This is not a level file written by the extractor.");
  }
  const level = value as Level;
  if (level.walle_geo_level !== SCHEMA_VERSION) {
    fail(`This level file uses schema ${String(level.walle_geo_level)}; this viewer reads schema ${SCHEMA_VERSION}. ` +
      "Extract the level again with the matching extractor.");
  }
  if (typeof level.level !== "string" || !Array.isArray(level.materials) || !Array.isArray(level.bitmaps) ||
      !Array.isArray(level.meshes) ||
      !Array.isArray(level.nodes) || !Array.isArray(level.triggers) || !Array.isArray(level.splines) ||
      !Array.isArray(level.markers) || !Array.isArray(level.collision_shapes) || typeof level.coverage !== "object" ||
      level.coverage === null) {
    fail("The level file is incomplete.");
  }
  checkCoverage(level.coverage);
  level.nodes.forEach((node, index) => {
    if (typeof node !== "object" || node === null || !Array.isArray(node.world) || node.world.length !== 16 ||
        !node.world.every(Number.isFinite)) {
      fail(`Node ${index} has no world matrix.`);
    }
    const meshes = [...(node.mesh === undefined ? [] : [node.mesh]), ...(Array.isArray(node.parts) ? node.parts : [])];
    if (node.sky !== undefined && typeof node.sky !== "boolean") fail(`Node ${index} has a bad sky flag.`);
    if ((node.parts !== undefined && (!Array.isArray(node.parts) || node.mesh === undefined)) ||
        !meshes.every((mesh) => Number.isInteger(mesh) && mesh >= 0 && mesh < level.meshes.length)) {
      fail(`Node ${index} refers to a mesh that is not in the file.`);
    }
  });
  level.splines.forEach((spline, index) => {
    if (typeof spline !== "object" || spline === null || !Array.isArray(spline.points) || spline.points.length < 6 ||
        spline.points.length % 3 !== 0 || !spline.points.every(Number.isFinite)) {
      fail(`Spline ${index} is incomplete.`);
    }
  });
  level.markers.forEach((marker, index) => {
    if (typeof marker !== "object" || marker === null || typeof marker.kind !== "string" ||
        !isNumbers(marker.position, 3)) {
      fail(`Marker ${index} is incomplete.`);
    }
  });
  level.bitmaps.forEach((bitmap, index) => checkBitmap(bitmap, index));
  level.materials.forEach((material, index) => checkMaterial(material, index, level.bitmaps.length));
  level.meshes.forEach((mesh, index) => checkMesh(mesh, index, level.materials.length));
  level.collision_shapes.forEach((shape, index) => checkShape(shape, index, level.nodes.length));
  level.triggers.forEach((trigger, index) => checkTrigger(trigger, index, level.nodes.length));
  if (level.titles !== undefined && !(Array.isArray(level.titles) && level.titles.every((title) => typeof title === "string"))) {
    fail("The level file's titles are not a list of names.");
  }
  if (level.game !== undefined && typeof level.game !== "string") fail("The level file's game is not a name.");
  return level;
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isPacked(array: unknown, type: PackedArray["type"], count: number): boolean {
  const packed = array as Partial<PackedArray> | null;
  return typeof packed === "object" && packed !== null && packed.type === type && packed.count === count &&
    typeof packed.data === "string";
}

/** The numbers the panel prints must be there. */
function checkCoverage(coverage: Coverage): void {
  if (!isCount(coverage.nodes) || !isCount(coverage.nodes_drawn)) fail("The level file's coverage report is incomplete.");
  for (const field of [coverage.by_class, coverage.problems]) {
    if (field !== undefined && (typeof field !== "object" || field === null)) {
      fail("The level file's coverage report is incomplete.");
    }
  }
}

function isNumbers(value: unknown, length: number): boolean {
  return Array.isArray(value) && value.length === length && value.every(Number.isFinite);
}

/** A trigger must have its texts and exactly one shape: boxes or a sphere. */
function checkTrigger(trigger: LevelTrigger, index: number, nodeCount: number): void {
  const ok = typeof trigger === "object" && trigger !== null && Number.isInteger(trigger.node) && trigger.node >= 0 &&
    trigger.node < nodeCount && typeof trigger.id === "string" && typeof trigger.category === "string" &&
    typeof trigger.label === "string" && (trigger.mission === null || typeof trigger.mission === "string") &&
    (trigger.mission_title === undefined || typeof trigger.mission_title === "string") &&
    Array.isArray(trigger.properties) && trigger.properties.every((line) => typeof line === "string") &&
    Array.isArray(trigger.scenes) && trigger.scenes.every((scene) => typeof scene?.scene === "string" &&
      typeof scene.key === "string" && typeof scene.when === "string" && typeof scene.avoid === "string" &&
      (scene.kind === "cutscene" || scene.kind === "movie")) &&
    (trigger.effects === undefined || (Array.isArray(trigger.effects) && trigger.effects.every((text) => typeof text === "string"))) &&
    ((Array.isArray(trigger.boxes) && trigger.boxes.length > 0 && trigger.boxes.every((box) => isNumbers(box, 16)) &&
      trigger.sphere === undefined) ||
     (trigger.boxes === undefined && isNumbers(trigger.sphere, 4) && trigger.sphere![3] >= 0));
  if (!ok) fail(`Trigger ${index} is incomplete.`);
}

const BLOCK_BYTES = { dxt1: 8, dxt5: 16 } as const;

/** A level's byte size from its format: DXT blocks of 4 x 4 texels, or 4 bytes per RGBA texel. */
export function levelBytes(format: LevelBitmap["format"], width: number, height: number): number {
  if (format === "rgba8") return width * height * 4;
  return Math.max(1, Math.ceil(width / 4)) * Math.max(1, Math.ceil(height / 4)) * BLOCK_BYTES[format];
}

/** Every mip level must have the size its format gives and lie inside the data. */
function checkBitmap(bitmap: LevelBitmap, index: number): void {
  const ok = typeof bitmap === "object" && bitmap !== null && typeof bitmap.id === "string" &&
    isCount(bitmap.width) && isCount(bitmap.height) && bitmap.width > 0 && bitmap.height > 0 &&
    (bitmap.format === "dxt1" || bitmap.format === "dxt5" || bitmap.format === "rgba8") &&
    (bitmap.transparency === "opaque" || bitmap.transparency === "cutout" || bitmap.transparency === "blend") &&
    isCount(bitmap.data?.count) && isPacked(bitmap.data, "u8", bitmap.data.count) &&
    Array.isArray(bitmap.levels) && bitmap.levels.length > 0 && bitmap.levels.every((level) =>
      Array.isArray(level) && level.length === 4 && level.every(isCount) && level[0] > 0 && level[1] > 0 &&
      level[3] === levelBytes(bitmap.format, level[0], level[1]) && level[2] + level[3] <= bitmap.data.count) &&
    bitmap.levels[0][0] === bitmap.width && bitmap.levels[0][1] === bitmap.height;
  if (!ok) fail(`Texture ${index} is incomplete.`);
}

function checkMaterial(material: LevelMaterial, index: number, bitmapCount: number): void {
  const ok = typeof material === "object" && material !== null && typeof material.id === "string" &&
    (material.texture === undefined || (Number.isInteger(material.texture) && material.texture >= 0 &&
      material.texture < bitmapCount)) &&
    (material.uv_transform === undefined || isNumbers(material.uv_transform, 6)) &&
    (material.flags === undefined || isCount(material.flags)) &&
    (material.diffuse === undefined || isNumbers(material.diffuse, 4)) &&
    (material.emission === undefined || isNumbers(material.emission, 3));
  if (!ok) fail(`Material ${index} is incomplete.`);
}

function isMask(value: unknown): boolean {
  return value === null || (Number.isInteger(value) && (value as number) >= 0);
}

function checkShape(shape: LevelCollisionShape, index: number, nodeCount: number): void {
  const ok = typeof shape === "object" && shape !== null && Number.isInteger(shape.node) && shape.node >= 0 &&
    shape.node < nodeCount && typeof shape.from === "string" && Number.isInteger(shape.mask) && shape.mask >= 0 &&
    ((shape.kind === "box" && isNumbers(shape.box, 16)) ||
     (shape.kind === "sphere" && isNumbers(shape.sphere, 4) && shape.sphere![3] >= 0));
  if (!ok) fail(`Collision shape ${index} is incomplete.`);
}

/** A mesh's collision triangles must fit their arrays; that every index lies inside the vertex list
 *  is checked when they are decoded. */
function checkCollision(collision: LevelCollision, index: number): void {
  const vertices = (collision?.positions?.count ?? -1) / 3;
  const ok = typeof collision === "object" && collision !== null && Number.isInteger(vertices) &&
    isPacked(collision.positions, "f32", 3 * vertices) && isCount(collision.indices?.count) &&
    collision.indices.count % 3 === 0 && isPacked(collision.indices, "u16", collision.indices.count) &&
    Array.isArray(collision.groups) && collision.groups.every((group) => isCount(group?.first_index) &&
      isCount(group.index_count) && group.first_index + group.index_count <= collision.indices.count &&
      isMask(group.mask));
  if (!ok) fail(`Mesh ${index} has collision triangles that do not fit their arrays.`);
}

/** Buffers and groups must have the sizes they declare, so nothing is read outside an array later.
 *  That every index lies inside its vertex buffer is checked when the indices are decoded. */
function checkMesh(mesh: LevelMesh, index: number, materialCount: number): void {
  if (typeof mesh !== "object" || mesh === null || typeof mesh.id !== "string" ||
      !Array.isArray(mesh.vertex_buffers) || !Array.isArray(mesh.index_buffers) || !Array.isArray(mesh.groups)) {
    fail(`Mesh ${index} is incomplete.`);
  }
  for (const vb of mesh.vertex_buffers) {
    if (!isCount(vb?.count) || !isPacked(vb.positions, "f32", 3 * vb.count) ||
        (vb.normals !== undefined && !isPacked(vb.normals, "f32", 3 * vb.count)) ||
        (vb.uvs !== undefined && !isPacked(vb.uvs, "f32", 2 * vb.count)) ||
        (vb.colours !== undefined && !isPacked(vb.colours, "u8", 3 * vb.count))) {
      fail(`Mesh ${index} has a vertex buffer whose arrays do not match its vertex count.`);
    }
  }
  for (const ib of mesh.index_buffers) {
    if (!isCount(ib?.count) || !isPacked(ib.indices, "u16", ib.count)) {
      fail(`Mesh ${index} has an index buffer whose array does not match its size.`);
    }
  }
  for (const group of mesh.groups) {
    const ib = mesh.index_buffers[group?.ib];
    if (!isCount(group?.first_index) || !isCount(group.index_count) || !mesh.vertex_buffers[group.vb] || !ib ||
        group.first_index + group.index_count > ib.count) {
      fail(`Mesh ${index} has a group that does not fit its buffers.`);
    }
    if (!Number.isInteger(group.material) || group.material < -1 || group.material >= materialCount) {
      fail(`Mesh ${index} has a group with a material that is not in the file.`);
    }
    if (group.mask !== undefined && !isMask(group.mask)) fail(`Mesh ${index} has a group with a bad collision mask.`);
  }
  if (mesh.collision !== undefined) checkCollision(mesh.collision, index);
}

/** Throws unless every index drawn by a group of `mesh` lies inside the group's vertex buffer. */
export function checkGroupIndices(mesh: LevelMesh, ib: number, indices: Uint16Array): void {
  for (const group of mesh.groups) {
    if (group.ib !== ib) continue;
    const limit = mesh.vertex_buffers[group.vb].count;
    for (let at = group.first_index; at < group.first_index + group.index_count; at++) {
      if (indices[at] >= limit) fail(`Mesh ${mesh.id} has an index outside its vertex buffer.`);
    }
  }
}

const BYTES = { f32: 4, u16: 2, u8: 1 } as const;
const LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

function decodeBytes(array: PackedArray, type: PackedArray["type"]): ArrayBuffer {
  if (array.type !== type) fail(`Expected ${type} values, found ${array.type}.`);
  if (!LITTLE_ENDIAN) fail("This viewer needs a little-endian computer.");
  const binary = atob(array.data);
  if (binary.length !== array.count * BYTES[type]) fail("An array in the level file has the wrong length.");
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

export function decodeFloats(array: PackedArray): Float32Array {
  return new Float32Array(decodeBytes(array, "f32"));
}

export function decodeIndices(array: PackedArray): Uint16Array {
  return new Uint16Array(decodeBytes(array, "u16"));
}

export function decodeU8(array: PackedArray): Uint8Array {
  return new Uint8Array(decodeBytes(array, "u8"));
}
