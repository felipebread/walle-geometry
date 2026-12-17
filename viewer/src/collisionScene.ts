/** The collision layer: mesh collision triangles, patch surfaces by collision mask, and collision
 *  spheres and boxes. No DOM and no renderer here, so it also runs in tests.
 *
 *  Every piece of collision has a mask word (a material's, or the shape's own). The game's tests
 *  hit a piece when the mask shares a bit with the test's include mask and none with its exclude mask.
 *  Tests at WALL-E's position include bit 2 (the moving sphere of radius 0.5 also excludes bit 8, the 50-unit
 *  ray excludes nothing); the same include-2/exclude-8 pair is used by tests at other positions, so bit 2 may
 *  mean "characters" and not WALL-E alone; the camera's tests include bit 4. So a piece is grouped as solid to
 *  characters when it has bit 2 and not bit 8, and to the camera when it has bit 4. Bit 1 is set on every
 *  material, drawn or not. Bit 0x8000 is excluded by some tests but is not modelled: it is set only on collision
 *  spheres that have neither bit 2 nor bit 4. */
import {
  Box3, BufferAttribute, BufferGeometry, DoubleSide, EdgesGeometry, Float32BufferAttribute, Group, LineBasicMaterial,
  LineSegments, Matrix4, Mesh, MeshLambertMaterial, BoxGeometry, Vector3,
  type Intersection, type Material, type Raycaster,
} from "three";
import { decodeFloats, decodeIndices, LevelFormatError, type Level, type LevelCollisionShape } from "./levelFormat.ts";

export type CollisionKind = "both" | "walle" | "camera" | "neither" | "unknown";
export type CollisionPart = "meshes" | "surfaces" | "shapes";

/** The kinds as the panel shows them. The identifier `walle` is kept for the group of pieces that the
 *  game's tests at WALL-E's position can hit (include bit 2, exclude bit 8); the label says "characters"
 *  because other positions use the same masks. `note` is the tooltip. */
export const COLLISION_KINDS: readonly { kind: CollisionKind; label: string; colour: number; note: string }[] = [
  { kind: "both", label: "Solid to characters and camera", colour: 0xff8c1a,
    note: "Mask has bit 2 and not 8 (the tests seen at WALL-E's position) and bit 4 (the camera's tests)." },
  { kind: "walle", label: "Characters only (camera passes)", colour: 0x33ccff,
    note: "Bit 2 and not 8, without bit 4. Recorded at one standing position of WALL-E; other positions use the same bits." },
  { kind: "camera", label: "Camera only (characters pass)", colour: 0xff4dd2,
    note: "Bit 4 without bit 2: only the camera's tests include it." },
  { kind: "neither", label: "Neither", colour: 0x9a9a9a,
    note: "No bit that the recorded tests include. Hidden by default." },
  { kind: "unknown", label: "Material not in pack (unconfirmed)", colour: 0xe6e600,
    note: "The patch's material animation names no material. The game's surface tests read the material's mask " +
      "without a null check, so such a patch cannot be hit safely: it may never be tested. Hidden by default." },
];
const KIND_INDEX = new Map(COLLISION_KINDS.map((entry, index) => [entry.kind, index]));

/** Bits of a piece's mask that the game's tests read (see the comment at the top). */
export const WALLE_INCLUDE = 2;
export const WALLE_EXCLUDE = 8;
export const CAMERA_INCLUDE = 4;

/** The group a mask belongs to; null (the material is not in the pack) is "unknown". */
export function maskKind(mask: number | null | undefined): CollisionKind {
  if (mask === null || mask === undefined) return "unknown";
  const walle = (mask & WALLE_INCLUDE) !== 0 && (mask & WALLE_EXCLUDE) === 0;
  const camera = (mask & CAMERA_INCLUDE) !== 0;
  return walle && camera ? "both" : walle ? "walle" : camera ? "camera" : "neither";
}

export interface CollisionStats {
  meshTriangles: number;    // per mesh, not multiplied by placements
  surfaceTriangles: number;
  shapes: number;
  byKind: Record<CollisionKind, number>; // triangles and shapes, per placement
}

interface Piece {
  object: Mesh | LineSegments;
  part: CollisionPart;
  sky: boolean;  // belongs to a node of the level's sky
  count: number; // what the piece stands for: 1, or the shapes a merged line object holds
}

const SPHERE_SEGMENTS = 32;

/** Three circles (one per axis plane) of radius 1, as line segments. */
export function wireSphere(): BufferGeometry {
  const points: number[] = [];
  for (let axis = 0; axis < 3; axis++) {
    for (let i = 0; i < SPHERE_SEGMENTS; i++) {
      for (const step of [i, i + 1]) {
        const angle = (step / SPHERE_SEGMENTS) * Math.PI * 2;
        const [a, b] = [Math.cos(angle), Math.sin(angle)];
        points.push(...(axis === 0 ? [0, a, b] : axis === 1 ? [a, 0, b] : [a, b, 0]));
      }
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(points, 3));
  return geometry;
}

interface Outline {
  template: BufferGeometry; // shared unit cube or sphere
  matrix: Matrix4;
  firstVertex: number;
}

/** Draw a whole batch at once, but pick each outline in its original coordinates. For a thin box,
 *  even the tolerance of a ray near an edge depends on which axis it approaches from. */
export class ShapeLines extends LineSegments {
  private readonly outlines: readonly Outline[];
  private readonly picker: LineSegments;

  constructor(geometry: BufferGeometry, material: Material, outlines: readonly Outline[]) {
    super(geometry, material);
    this.outlines = outlines;
    this.picker = new LineSegments(geometry, material);
  }

  override raycast(raycaster: Raycaster, intersects: Intersection[]): void {
    for (const outline of this.outlines) {
      // Three checks the bounding sphere before transforming the ray and testing the unit edges.
      this.picker.geometry = outline.template;
      this.picker.matrixWorld.multiplyMatrices(this.matrixWorld, outline.matrix);
      const start = intersects.length;
      this.picker.raycast(raycaster, intersects);
      // Report vertices in the drawn batch so material visibility and the node lookup still work.
      for (let i = start; i < intersects.length; i++) {
        const hit = intersects[i];
        hit.object = this;
        hit.index = outline.firstVertex + hit.index!;
      }
    }
  }
}

export class CollisionScene {
  readonly root = new Group();
  readonly stats: CollisionStats;
  private readonly pieces: Piece[] = [];
  private readonly disposables: { dispose(): void }[] = [];
  private readonly surfaceMaterials: MeshLambertMaterial[];
  private readonly lineMaterials: LineBasicMaterial[];
  private readonly box = new Box3();
  private readonly partsShown: Record<CollisionPart, boolean> = { meshes: true, surfaces: true, shapes: true };

  constructor(level: Level) {
    // One material per kind, shared by every piece; hiding a kind hides its material.
    this.surfaceMaterials = COLLISION_KINDS.map(({ colour }) => new MeshLambertMaterial({
      color: colour, side: DoubleSide, transparent: true, opacity: 0.6, depthWrite: false,
      // Drawn just in front of the visible geometry it usually coincides with.
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    }));
    this.lineMaterials = COLLISION_KINDS.map(({ colour }) => new LineBasicMaterial({ color: colour }));
    this.disposables.push(...this.surfaceMaterials, ...this.lineMaterials);
    const byKind = Object.fromEntries(COLLISION_KINDS.map(({ kind }) => [kind, 0])) as Record<CollisionKind, number>;
    const geometries = new Map<number, BufferGeometry | null>(); // by mesh index
    const matrix = new Matrix4();
    const scratch = new Box3();
    let meshTriangles = 0;
    let surfaceTriangles = 0;
    for (const node of level.nodes) {
      if (node.mesh === undefined) continue;
      matrix.fromArray(node.world);
      for (const index of [node.mesh, ...(node.parts ?? [])]) {
        if (!geometries.has(index)) {
          const geometry = this.geometryFor(level, index);
          geometries.set(index, geometry);
          if (geometry) {
            const count = geometry.groups.reduce((sum, group) => sum + group.count, 0) / 3;
            if (level.meshes[index].kind === "surface") surfaceTriangles += count;
            else meshTriangles += count;
          }
        }
        const geometry = geometries.get(index);
        if (!geometry) continue;
        const object = new Mesh(geometry, this.surfaceMaterials);
        object.matrixAutoUpdate = false;
        object.matrix.copy(matrix);
        object.name = node.id;
        this.root.add(object);
        this.pieces.push({ object, part: level.meshes[index].kind === "surface" ? "surfaces" : "meshes",
          sky: node.sky === true, count: 1 });
        if (node.sky !== true) this.box.union(scratch.copy(geometry.boundingBox!).applyMatrix4(matrix));
        for (const group of geometry.groups) byKind[COLLISION_KINDS[group.materialIndex!].kind] += group.count / 3;
      }
    }
    this.addShapes(level, byKind, new Set(level.nodes.flatMap((node, index) => node.sky ? [index] : [])));
    this.root.updateMatrixWorld(true);
    this.stats = { meshTriangles, surfaceTriangles, shapes: level.collision_shapes.length, byKind };
    this.applyVisibility(); // the sky's pieces start hidden
  }

  /** The collision geometry of a mesh entry: its collision triangles, or a surface's own triangles.
   *  Groups use the kind index as material index. Null for a mesh without collision. */
  private geometryFor(level: Level, index: number): BufferGeometry | null {
    const mesh = level.meshes[index];
    const geometry = new BufferGeometry();
    if (mesh.kind === "surface") {
      // Each chunk of a surface is its own vertex buffer; they are merged into one geometry here.
      const indices: number[] = [];
      const groups: { start: number; count: number; kind: number }[] = [];
      let base = 0;
      const decoded = mesh.index_buffers.map((ib) => decodeIndices(ib.indices));
      const buffers = mesh.vertex_buffers.map((vb) => decodeFloats(vb.positions));
      const offsets = buffers.map((buffer) => { const at = base; base += buffer.length / 3; return at; });
      for (const group of mesh.groups) {
        const values = decoded[group.ib];
        const limit = mesh.vertex_buffers[group.vb].count;
        const start = indices.length;
        for (let at = group.first_index; at < group.first_index + group.index_count; at++) {
          if (values[at] >= limit) throw new LevelFormatError(`Mesh ${mesh.id} has an index outside its vertex buffer.`);
          indices.push(values[at] + offsets[group.vb]);
        }
        groups.push({ start, count: group.index_count, kind: KIND_INDEX.get(maskKind(group.mask))! });
      }
      const merged = new Float32Array(base * 3);
      buffers.forEach((buffer, number) => merged.set(buffer, offsets[number] * 3));
      geometry.setAttribute("position", new BufferAttribute(merged, 3));
      geometry.setIndex(new BufferAttribute(base > 65535 ? new Uint32Array(indices) : new Uint16Array(indices), 1));
      for (const group of groups) geometry.addGroup(group.start, group.count, group.kind);
    } else if (mesh.collision) {
      const positions = decodeFloats(mesh.collision.positions);
      const values = decodeIndices(mesh.collision.indices);
      const limit = positions.length / 3;
      for (const value of values) {
        if (value >= limit) throw new LevelFormatError(`Mesh ${mesh.id} has a collision index outside its vertices.`);
      }
      geometry.setAttribute("position", new BufferAttribute(positions, 3));
      geometry.setIndex(new BufferAttribute(values, 1));
      for (const group of mesh.collision.groups) {
        geometry.addGroup(group.first_index, group.index_count, KIND_INDEX.get(maskKind(group.mask))!);
      }
    } else {
      return null;
    }
    geometry.computeVertexNormals();
    geometry.computeBoundingBox();
    this.disposables.push(geometry);
    return geometry;
  }

  private addShapes(level: Level, byKind: Record<CollisionKind, number>, skyNodes: ReadonlySet<number>): void {
    const shapes: readonly LevelCollisionShape[] = level.collision_shapes;
    if (shapes.length === 0) return;
    const cube = new BoxGeometry(1, 1, 1);
    const cubeEdges = new EdgesGeometry(cube);
    cube.dispose();
    const sphere = wireSphere();
    cubeEdges.computeBoundingSphere();
    sphere.computeBoundingSphere();
    this.disposables.push(cubeEdges, sphere);
    // One line object per kind and sky/not-sky: the kind decides the material (and so the colour and whether it is
    // shown), the sky decides when the object is shown. Each batch is filled shape by shape.
    interface Batch {
      kind: CollisionKind; sky: boolean; positions: number[]; nodes: string[]; outlines: Outline[];
    }
    const batches = new Map<string, Batch>();
    const matrix = new Matrix4();
    const point = new Vector3();
    const low = new Vector3();
    const high = new Vector3();
    const scratch = new Box3();
    for (const shape of shapes) {
      const kind = maskKind(shape.mask);
      const sky = skyNodes.has(shape.node);
      const key = `${kind}/${sky}`;
      let batch = batches.get(key);
      if (!batch) {
        batch = { kind, sky, positions: [], nodes: [], outlines: [] };
        batches.set(key, batch);
      }
      if (shape.kind === "box") matrix.fromArray(shape.box!);
      else {
        const [x, y, z, radius] = shape.sphere!;
        matrix.makeScale(radius, radius, radius).setPosition(x, y, z);
      }
      const unit = shape.kind === "box" ? cubeEdges : sphere;
      const template = unit.getAttribute("position");
      const nodeId = level.nodes[shape.node]?.id ?? "";
      batch.outlines.push({ template: unit, matrix: matrix.clone(), firstVertex: batch.positions.length / 3 });
      low.set(Infinity, Infinity, Infinity);
      high.set(-Infinity, -Infinity, -Infinity);
      for (let at = 0; at < template.count; at++) {
        point.fromBufferAttribute(template, at).applyMatrix4(matrix);
        batch.positions.push(point.x, point.y, point.z);
        low.min(point);
        high.max(point);
      }
      for (let segment = 0; segment < template.count / 2; segment++) batch.nodes.push(nodeId);
      if (!sky) this.box.union(scratch.set(low, high));
      byKind[kind] += 1;
    }
    for (const batch of batches.values()) {
      const geometry = new BufferGeometry();
      geometry.setAttribute("position", new Float32BufferAttribute(batch.positions, 3));
      geometry.computeBoundingSphere();
      this.disposables.push(geometry);
      const object = new ShapeLines(geometry, this.lineMaterials[KIND_INDEX.get(batch.kind)!], batch.outlines);
      object.matrixAutoUpdate = false;
      object.userData.segmentNodes = batch.nodes;
      this.root.add(object);
      this.pieces.push({ object, part: "shapes", sky: batch.sky, count: batch.outlines.length });
    }
  }

  /** The box around all collision pieces but the sky's. Empty for a level without any. */
  bounds(): Box3 {
    return this.box.clone();
  }

  setVisible(visible: boolean): void {
    this.root.visible = visible;
  }

  setPartVisible(part: CollisionPart, visible: boolean): void {
    this.partsShown[part] = visible;
    this.applyVisibility();
  }

  /** Collision of the sky's nodes follows the sky's own checkbox (hidden by default). */
  setSkyVisible(visible: boolean): void {
    this.skyShown = visible;
    this.applyVisibility();
  }

  private skyShown = false;

  private applyVisibility(): void {
    for (const piece of this.pieces) piece.object.visible = this.partsShown[piece.part] && (!piece.sky || this.skyShown);
  }

  setKindVisible(kind: CollisionKind, visible: boolean): void {
    const index = KIND_INDEX.get(kind)!;
    this.surfaceMaterials[index].visible = visible;
    this.lineMaterials[index].visible = visible;
  }

  isKindVisible(kind: CollisionKind): boolean {
    return this.surfaceMaterials[KIND_INDEX.get(kind)!].visible;
  }

  setOpacity(opacity: number): void {
    const value = Math.min(1, Math.max(0, opacity));
    for (const material of this.surfaceMaterials) {
      const transparent = value < 1;
      if (material.transparent !== transparent) {
        material.transparent = transparent;
        material.needsUpdate = true;
      }
      material.opacity = value;
      material.depthWrite = !transparent;
    }
  }

  /** The pieces drawn for one part (a merged line object counts its shapes); for tests and the status line. */
  count(part: CollisionPart): number {
    return this.pieces.filter((piece) => piece.part === part).reduce((sum, piece) => sum + piece.count, 0);
  }

  dispose(): void {
    for (const item of this.disposables) item.dispose();
    this.root.clear();
  }
}
