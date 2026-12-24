/** Builds the three.js objects for one level. No DOM and no renderer here, so it also runs in tests.
 *
 *  The game's coordinates are right-handed with Y up, as in three.js, so positions and matrices
 *  are used unchanged. The game's triangles run clockwise seen from the front and three.js
 *  expects counter-clockwise, so the index order of every triangle is reversed here.
 *
 *  In the "texture" colour mode each material shows its diffuse texture tinted by its diffuse colour.
 *  Its render flags decide the rest: transparent (blended at the diffuse alpha), alpha-tested or
 *  additive; a bitmap with one-bit or full alpha is alpha-tested or blended as well. The colour of a point
 *  is the game's: (diffuse x light + emission) x vertex colour x texture. Parts without
 *  texture coordinates, and materials without a texture, get the colour the "material" mode gives
 *  them. Textures are built the first time that mode is chosen. The game's material animations
 *  (blinking, scrolling, fading) are not applied: a material shows its stored state, so some additive
 *  effects with a black stored colour add nothing. */
import {
  AdditiveBlending, Box3, BufferAttribute, BufferGeometry, Color, DoubleSide, Group, Matrix4, Mesh,
  MeshLambertMaterial, NormalBlending, SRGBColorSpace, type Texture,
} from "three";
import { checkGroupIndices, decodeFloats, decodeIndices, decodeU8, type Level, type LevelMesh } from "./levelFormat.ts";
import { buildTexture, withTransform } from "./textures.ts";

export type ColourMode = "texture" | "plain" | "object" | "material";

export interface SceneOptions {
  /** The graphics card takes DXT textures in sRGB, so they need not be decoded first. */
  compressedTextures?: boolean;
}

export interface SceneStyle {
  colour: ColourMode;
  opacity: number; // 0..1
}

export interface SceneStats {
  placements: number; // nodes drawn
  meshes: number;     // distinct meshes among them
  vertices: number;
  triangles: number;  // per mesh, not multiplied by placements
  surfaceTriangles: number; // of these, from patch surfaces
  textures: number;   // textures in the level file
  compressedTextures: boolean; // handed to the graphics card as stored (else decoded first)
  skyPlacements: number; // placements that belong to the sky (hidden unless the sky is shown)
}

/** three.js draws a transparent double-sided material twice (back faces, then front faces), which doubles its draw
 *  calls; a single pass draws each triangle once, in mesh order. */
const SINGLE_PASS = true;
const PLAIN_COLOUR = 0x9fb2c6;
const SURFACE_COLOUR = 0xc9b48c; // sand: surfaces are mostly ground

/** three.js adds a material's emission after the texture; the games multiply it with the vertex colour and the texture. */
function emitThroughTexture(shader: { fragmentShader: string }): void {
  shader.fragmentShader = shader.fragmentShader.replace("#include <emissivemap_fragment>", `
    #ifdef USE_MAP
      totalEmissiveRadiance *= sampledDiffuseColor.rgb;
    #endif
    #ifdef USE_COLOR
      totalEmissiveRadiance *= vColor.rgb;
    #endif`);
}

interface Part {
  geometry: BufferGeometry;
  slots: number[]; // level material index per material slot of the geometry, -1 for none
  textured: boolean; // has texture coordinates
  coloured: boolean; // has vertex colours
}

/** What a material keeps besides its three.js state, so the opacity slider can be applied on top. */
interface MaterialBase {
  opacity: number;  // the material's own: its diffuse alpha when it is drawn transparent, else 1
  blend: boolean;   // drawn blended even at full layer opacity
}

// Material render flags (level file `flags`), inferred from the data.
const FLAG_TRANSPARENT = 0x20;
const FLAG_ALPHA_TEST = 0x40;
const FLAG_ADDITIVE = 0x1000;

interface Placement {
  object: Mesh;
  surface: boolean;
  sky: boolean;     // part of the level's sky (Warp_Z subtree)
  mesh: number; // index into level.meshes
  part: Part;
}

/** Swap two corners of each triangle in the given index ranges, once per triangle even when ranges overlap. */
export function reverseWinding(indices: Uint16Array, ranges: Iterable<{ first: number; count: number }>): void {
  const done = new Uint8Array(indices.length);
  for (const { first, count } of ranges) {
    for (let at = first; at + 2 < first + count; at += 3) {
      if (done[at]) continue;
      done[at] = 1;
      const corner = indices[at + 1];
      indices[at + 1] = indices[at + 2];
      indices[at + 2] = corner;
    }
  }
}

/** Vertex colours are multiplied with the texture as they are stored, as on the PSP. three.js multiplies linear
 *  values, so each is converted like a texture's. */
function colourAttribute(colours: Uint8Array): BufferAttribute {
  const linear = Float32Array.from({ length: 256 }, (_, value) =>
    value <= 10 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4);
  return new BufferAttribute(Float32Array.from(colours, (value) => linear[value]), 3);
}

function buildParts(mesh: LevelMesh): Part[] {
  // One geometry per (vertex buffer, index buffer) pair the groups use; groups become material slots.
  const parts = new Map<string, Part>();
  const positions = new Map<number, BufferAttribute>();
  const normals = new Map<number, BufferAttribute | null>();
  const uvs = new Map<number, BufferAttribute | null>();
  const colours = new Map<number, BufferAttribute | null>();
  const indices = new Map<number, BufferAttribute>();
  for (const group of mesh.groups) {
    if (group.index_count === 0) continue;
    const key = `${group.vb}:${group.ib}`;
    let part = parts.get(key);
    if (!part) {
      const vb = mesh.vertex_buffers[group.vb];
      if (!positions.has(group.vb)) {
        positions.set(group.vb, new BufferAttribute(decodeFloats(vb.positions), 3));
        normals.set(group.vb, vb.normals ? new BufferAttribute(decodeFloats(vb.normals), 3) : null);
        uvs.set(group.vb, vb.uvs ? new BufferAttribute(decodeFloats(vb.uvs), 2) : null);
        colours.set(group.vb, vb.colours ? colourAttribute(decodeU8(vb.colours)) : null);
      }
      if (!indices.has(group.ib)) {
        const values = decodeIndices(mesh.index_buffers[group.ib].indices);
        checkGroupIndices(mesh, group.ib, values);
        reverseWinding(values, mesh.groups.filter((other) => other.ib === group.ib)
          .map((other) => ({ first: other.first_index, count: other.index_count })));
        indices.set(group.ib, new BufferAttribute(values, 1));
      }
      const geometry = new BufferGeometry();
      geometry.setAttribute("position", positions.get(group.vb)!);
      const normal = normals.get(group.vb);
      if (normal) geometry.setAttribute("normal", normal);
      const uv = uvs.get(group.vb);
      if (uv) geometry.setAttribute("uv", uv);
      const colour = colours.get(group.vb);
      if (colour) geometry.setAttribute("color", colour);
      geometry.setIndex(indices.get(group.ib)!);
      part = { geometry, slots: [], textured: Boolean(uv), coloured: Boolean(colour) };
      parts.set(key, part);
    }
    let slot = part.slots.indexOf(group.material);
    if (slot < 0) slot = part.slots.push(group.material) - 1;
    part.geometry.addGroup(group.first_index, group.index_count, slot);
  }
  for (const part of parts.values()) {
    if (!part.geometry.getAttribute("normal")) part.geometry.computeVertexNormals();
    part.geometry.computeBoundingBox();
  }
  return [...parts.values()];
}

export class LevelScene {
  readonly root = new Group();
  readonly stats: SceneStats;
  readonly name: string;
  private readonly level: Level;
  private readonly placements: Placement[] = [];
  private readonly geometries: BufferGeometry[] = [];
  private readonly box = new Box3();
  private materials = new Map<string, MeshLambertMaterial>(); // by colour or level material, for the current mode
  private readonly bases = new Map<MeshLambertMaterial, MaterialBase>();
  private readonly textures = new Map<number, Texture>();     // by level material index
  private readonly images = new Map<number, Texture>();       // by bitmap index
  private readonly compressedTextures: boolean;
  private colourMode: ColourMode | null = null;
  private opacity = 1;

  constructor(level: Level, options: SceneOptions = {}) {
    this.level = level;
    this.compressedTextures = options.compressedTextures ?? false;
    this.name = level.level;
    const partsByMesh = new Map<number, Part[]>();
    const matrix = new Matrix4();
    const box = new Box3();
    let vertices = 0;
    let triangles = 0;
    let surfaceTriangles = 0;
    for (const node of level.nodes) {
      if (node.mesh === undefined) continue;
      // The stored matrix is for row vectors (p' = p x M); its 16 numbers in file order are
      // exactly the column-major array three.js expects for column vectors.
      matrix.fromArray(node.world);
      for (const meshIndex of [node.mesh, ...(node.parts ?? [])]) {
        const mesh = level.meshes[meshIndex];
        const surface = mesh.kind === "surface";
        let parts = partsByMesh.get(meshIndex);
        if (!parts) {
          parts = buildParts(mesh);
          partsByMesh.set(meshIndex, parts);
          for (const part of parts) this.geometries.push(part.geometry);
          const count = mesh.groups.reduce((sum, group) => sum + group.index_count, 0) / 3;
          vertices += mesh.vertex_buffers.reduce((sum, vb) => sum + vb.count, 0);
          triangles += count;
          if (surface) surfaceTriangles += count;
        }
        for (const part of parts) {
          const object = new Mesh(part.geometry);
          object.matrixAutoUpdate = false;
          object.matrix.copy(matrix);
          object.visible = mesh.visible;
          object.name = node.id;
          this.root.add(object);
          const sky = node.sky === true;
          this.placements.push({ object, surface, sky, mesh: meshIndex, part });
          // The sky sits over the level at its stored place; it is left out of the box "Fit view" uses.
          if (mesh.visible && !sky) this.box.union(box.copy(part.geometry.boundingBox!).applyMatrix4(matrix));
        }
      }
    }
    this.root.updateMatrixWorld(true);
    this.stats = {
      placements: level.nodes.filter((node) => node.mesh !== undefined).length,
      meshes: partsByMesh.size,
      vertices,
      triangles,
      surfaceTriangles,
      textures: level.bitmaps.length,
      compressedTextures: this.compressedTextures,
      skyPlacements: this.placements.filter((placement) => placement.sky).length,
    };
    this.applyVisibility();
  }

  /** The box around the visible geometry, sky left out. Empty for a level without any. */
  bounds(): Box3 {
    return this.box.clone();
  }

  /** Opacity changes update the existing materials in place; only a new colour mode rebuilds them. */
  setStyle(style: SceneStyle): void {
    this.opacity = Math.min(1, Math.max(0, style.opacity));
    if (style.colour !== this.colourMode) this.assignMaterials(style.colour);
    for (const material of this.materials.values()) this.applyOpacity(material);
  }

  /** The number of textures built so far (they are built when the texture mode is first chosen). */
  texturesBuilt(): number {
    return this.images.size;
  }

  private applyOpacity(material: MeshLambertMaterial): void {
    const base = this.bases.get(material) ?? { opacity: 1, blend: false };
    const transparent = base.blend || this.opacity < 1;
    if (material.transparent !== transparent) {
      material.transparent = transparent;
      material.needsUpdate = true; // the shader differs for opaque and transparent materials
    }
    material.opacity = base.opacity * this.opacity;
    material.depthWrite = !transparent;
  }

  private assignMaterials(mode: ColourMode): void {
    const previous = this.materials;
    this.materials = new Map();
    const perPart = new Map<Part, MeshLambertMaterial[]>(); // placements of one mesh share their list
    for (const placement of this.placements) {
      let materials = perPart.get(placement.part);
      if (!materials) {
        const part = placement.part;
        materials = part.slots.map((slot) => (mode === "texture" && part.textured && this.texture(slot)
          ? this.texturedMaterial(slot, part.coloured)
          : mode === "texture" ? this.material(this.colourFor("material", placement.mesh, slot), slot, part.coloured)
          : this.material(this.colourFor(mode, placement.mesh, slot))));
        perPart.set(placement.part, materials);
      }
      // Always a list, even for one slot: three.js ignores geometry.groups for a single material
      // and would draw the whole index buffer, including indices that belong to no group.
      placement.object.material = materials;
    }
    for (const material of previous.values()) {
      material.dispose();
      this.bases.delete(material);
    }
    this.colourMode = mode;
  }

  /** The texture of a level material (with its coordinate transform), or null when it has none. */
  private texture(materialIndex: number): Texture | null {
    const material = this.level.materials[materialIndex];
    if (material?.texture === undefined) return null;
    let texture = this.textures.get(materialIndex);
    if (!texture) {
      let image = this.images.get(material.texture);
      if (!image) {
        image = buildTexture(this.level.bitmaps[material.texture], this.compressedTextures);
        this.images.set(material.texture, image);
      }
      texture = material.uv_transform ? withTransform(image, material.uv_transform) : image;
      this.textures.set(materialIndex, texture);
    }
    return texture;
  }

  private texturedMaterial(materialIndex: number, vertexColors: boolean): MeshLambertMaterial {
    const key = `t${materialIndex}${vertexColors ? "v" : ""}`;
    let material = this.materials.get(key);
    if (!material) {
      const source = this.level.materials[materialIndex];
      const bitmap = this.level.bitmaps[source.texture!];
      const diffuse = source.diffuse ?? [1, 1, 1, 1];
      const flags = source.flags ?? 0;
      const additive = (flags & FLAG_ADDITIVE) !== 0;
      const transparent = (flags & FLAG_TRANSPARENT) !== 0;
      material = new MeshLambertMaterial({
        map: this.texture(materialIndex), side: DoubleSide, forceSinglePass: SINGLE_PASS, vertexColors,
        color: new Color().setRGB(diffuse[0], diffuse[1], diffuse[2], SRGBColorSpace),
        alphaTest: bitmap.transparency === "cutout" || (flags & FLAG_ALPHA_TEST) !== 0 ? 0.5 : 0,
        blending: additive ? AdditiveBlending : NormalBlending,
      });
      this.emit(material, materialIndex);
      this.bases.set(material, {
        opacity: transparent ? Math.min(1, Math.max(0, diffuse[3])) : 1,
        blend: transparent || additive || bitmap.transparency === "blend",
      });
      this.materials.set(key, material);
    }
    return material;
  }

  private colourFor(mode: ColourMode, mesh: number, materialIndex: number): number {
    if (this.level.meshes[mesh].kind === "surface" && mode !== "object") return SURFACE_COLOUR;
    if (mode === "object") {
      // A stable colour per mesh, so repeated objects are recognisable and neighbours differ.
      const hue = (Number.parseInt(this.level.meshes[mesh].id, 16) % 360) / 360;
      return new Color().setHSL(hue, 0.45, 0.62).getHex();
    }
    if (mode === "material") {
      const diffuse = this.level.materials[materialIndex]?.diffuse;
      if (diffuse && diffuse.length >= 3) {
        return new Color().setRGB(diffuse[0], diffuse[1], diffuse[2], SRGBColorSpace).getHex(SRGBColorSpace);
      }
    }
    return PLAIN_COLOUR;
  }

  /** Give a material the emission of a level material, where that has one. */
  private emit(material: MeshLambertMaterial, materialIndex: number): void {
    const emission = this.level.materials[materialIndex]?.emission;
    if (!emission) return;
    material.emissive.setRGB(emission[0], emission[1], emission[2], SRGBColorSpace);
    material.onBeforeCompile = emitThroughTexture;
  }

  /** A material of one colour; for the "texture" mode with the emission of a level material and vertex colours. */
  private material(colour: number, emissionOf = -1, vertexColors = false): MeshLambertMaterial {
    if (!this.level.materials[emissionOf]?.emission) emissionOf = -1;
    const key = `c${colour}e${emissionOf}${vertexColors ? "v" : ""}`;
    let material = this.materials.get(key);
    if (!material) {
      // Both sides are drawn, so geometry is also visible from behind and from outside the level.
      material = new MeshLambertMaterial({ color: colour, side: DoubleSide, forceSinglePass: SINGLE_PASS, vertexColors });
      this.emit(material, emissionOf);
      this.materials.set(key, material);
    }
    return material;
  }

  /** Show or hide the meshes (everything but the patch surfaces). */
  setVisible(visible: boolean): void {
    this.meshesShown = visible;
    this.applyVisibility();
  }

  /** Show or hide the patch surfaces (mostly ground). */
  setSurfacesVisible(visible: boolean): void {
    this.surfacesShown = visible;
    this.applyVisibility();
  }

  /** Show or hide the sky: the nodes the level's Warp_Z lists. The game draws them around the camera,
   *  so at their stored place they cover the level; hidden by default. */
  setSkyVisible(visible: boolean): void {
    this.skyShown = visible;
    this.applyVisibility();
  }

  private meshesShown = true;
  private surfacesShown = true;
  private skyShown = false;

  private applyVisibility(): void {
    for (const placement of this.placements) {
      const meshVisible = this.level.meshes[placement.mesh].visible;
      placement.object.visible = meshVisible && (placement.surface ? this.surfacesShown : this.meshesShown) &&
        (!placement.sky || this.skyShown);
    }
  }

  dispose(): void {
    for (const geometry of this.geometries) geometry.dispose();
    for (const material of this.materials.values()) material.dispose();
    for (const texture of new Set([...this.textures.values(), ...this.images.values()])) texture.dispose();
    this.root.clear();
  }
}
