/** The level's textures as three.js textures. No DOM here, so it also runs in tests.
 *
 *  DXT1 and DXT5 data goes to the graphics card as it is stored when the card takes S3TC textures
 *  in sRGB (WEBGL_compressed_texture_s3tc and its _srgb partner) and the image's sides are multiples
 *  of 4, as WebGL asks of compressed textures (PZ_BOSS on PSP has one of 2 x 2); otherwise it is
 *  decoded here to 8-bit RGBA. Rows run from the top of the image down and texture coordinate (0, 0) is the top left,
 *  as in the game (D3D), so nothing is flipped.
 *
 *  A DXT1 block whose first colour is not above the second has three colours and a fourth, transparent entry. That
 *  entry is transparent (alpha 0) for a bitmap the level file marks as having alpha (cut-out or blended), on both
 *  paths: the card gets the RGBA flavour of DXT1. A bitmap marked opaque keeps it opaque black; many opaque
 *  ones use the entry, under blended materials too, and nothing shows that the game draws them with holes. */
import {
  CompressedTexture, DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, RGB_S3TC_DXT1_Format,
  RGBA_S3TC_DXT1_Format, RGBA_S3TC_DXT5_Format, RGBAFormat, SRGBColorSpace, type Texture, UnsignedByteType,
} from "three";
import { decodeU8, type LevelBitmap } from "./levelFormat.ts";

function rgb565(value: number, out: Uint8Array, at: number): void {
  out[at] = ((value >> 11) & 31) * 255 / 31 + 0.5 | 0;
  out[at + 1] = ((value >> 5) & 63) * 255 / 63 + 0.5 | 0;
  out[at + 2] = (value & 31) * 255 / 31 + 0.5 | 0;
}

/** The four colours of a DXT colour block (RGB, 3 bytes each). With `alwaysFour` (DXT5) the block
 *  always has four; a DXT1 block whose first colour is not above the second has three and black. */
function palette(c0: number, c1: number, alwaysFour: boolean, out: Uint8Array): void {
  rgb565(c0, out, 0);
  rgb565(c1, out, 3);
  for (let k = 0; k < 3; k++) {
    const a = out[k];
    const b = out[3 + k];
    if (alwaysFour || c0 > c1) {
      out[6 + k] = (2 * a + b) / 3 + 0.5 | 0;
      out[9 + k] = (a + 2 * b) / 3 + 0.5 | 0;
    } else {
      out[6 + k] = (a + b) / 2 + 0.5 | 0;
      out[9 + k] = 0; // the fourth entry: black, and transparent where the bitmap has one-bit alpha
    }
  }
}

/** One DXT1 or DXT5 mip level as 8-bit RGBA, rows from the top. `oneBitAlpha` (DXT1): the fourth entry of a
 *  three-colour block is transparent; otherwise every DXT1 texel is opaque. */
export function decodeDxt(format: "dxt1" | "dxt5", width: number, height: number, data: Uint8Array,
  oneBitAlpha = false): Uint8Array {
  const blockBytes = format === "dxt1" ? 8 : 16;
  const across = Math.max(1, Math.ceil(width / 4));
  const down = Math.max(1, Math.ceil(height / 4));
  if (data.length < across * down * blockBytes) throw new Error("A texture level is shorter than its size needs.");
  const out = new Uint8Array(width * height * 4);
  const colours = new Uint8Array(12);
  const alphas = new Uint8Array(8);
  for (let by = 0; by < down; by++) {
    for (let bx = 0; bx < across; bx++) {
      let at = (by * across + bx) * blockBytes;
      let alphaBits = 0n;
      if (format === "dxt5") {
        const a0 = data[at];
        const a1 = data[at + 1];
        alphas[0] = a0;
        alphas[1] = a1;
        for (let k = 1; k < 7; k++) {
          alphas[k + 1] = a0 > a1 ? ((7 - k) * a0 + k * a1) / 7 + 0.5 | 0
            : k < 5 ? ((5 - k) * a0 + k * a1) / 5 + 0.5 | 0 : k === 5 ? 0 : 255;
        }
        for (let k = 5; k >= 0; k--) alphaBits = (alphaBits << 8n) | BigInt(data[at + 2 + k]);
        at += 8;
      }
      const c0 = data[at] | (data[at + 1] << 8);
      const c1 = data[at + 2] | (data[at + 3] << 8);
      palette(c0, c1, format === "dxt5", colours);
      const holes = oneBitAlpha && format === "dxt1" && c0 <= c1; // entry 3 of this block is transparent
      const bits = (data[at + 4] | (data[at + 5] << 8) | (data[at + 6] << 16) | (data[at + 7] << 24)) >>> 0;
      for (let py = 0; py < 4; py++) {
        const y = by * 4 + py;
        if (y >= height) break;
        for (let px = 0; px < 4; px++) {
          const x = bx * 4 + px;
          if (x >= width) continue;
          const texel = py * 4 + px;
          const entry = (bits >>> (2 * texel)) & 3;
          const to = (y * width + x) * 4;
          out[to] = colours[3 * entry];
          out[to + 1] = colours[3 * entry + 1];
          out[to + 2] = colours[3 * entry + 2];
          out[to + 3] = format === "dxt5" ? alphas[Number((alphaBits >> BigInt(3 * texel)) & 7n)]
            : holes && entry === 3 ? 0 : 255;
        }
      }
    }
  }
  return out;
}

/** A texture for one level bitmap. `compressed`: hand DXT data to the card as it is. */
export function buildTexture(bitmap: LevelBitmap, compressed: boolean): Texture {
  const bytes = decodeU8(bitmap.data);
  const levels = bitmap.levels.map(([width, height, offset, size]) => ({
    width, height, data: bytes.subarray(offset, offset + size),
  }));
  const oneBitAlpha = bitmap.format === "dxt1" && bitmap.transparency !== "opaque";
  let texture: Texture;
  if (bitmap.format !== "rgba8" && compressed && bitmap.width % 4 === 0 && bitmap.height % 4 === 0) {
    const format = bitmap.format === "dxt5" ? RGBA_S3TC_DXT5_Format
      : oneBitAlpha ? RGBA_S3TC_DXT1_Format : RGB_S3TC_DXT1_Format;
    texture = new CompressedTexture(levels as unknown as ImageData[], bitmap.width, bitmap.height, format);
  } else {
    const rgba = levels.map((level) => ({
      width: level.width, height: level.height,
      data: bitmap.format === "rgba8" ? level.data
        : decodeDxt(bitmap.format, level.width, level.height, level.data, oneBitAlpha),
    }));
    const top = rgba[0];
    const data = new DataTexture(top.data, top.width, top.height, RGBAFormat, UnsignedByteType);
    if (rgba.length > 1) data.mipmaps = rgba as unknown as ImageData[];
    texture = data;
  }
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.flipY = false;
  texture.generateMipmaps = false;
  texture.magFilter = LinearFilter;
  texture.minFilter = levels.length > 1 ? LinearMipmapLinearFilter : LinearFilter;
  texture.anisotropy = 4;
  texture.name = bitmap.id;
  texture.needsUpdate = true;
  return texture;
}

/** A texture's copy with a material's texture coordinate transform, `[m00, m01, m10, m11, u, v]` for row
 *  vectors: (u', v') = (u, v) x M + (u, v offset). The image itself is shared. */
export function withTransform(texture: Texture, transform: number[]): Texture {
  const copy = texture.clone();
  const [m00, m01, m10, m11, du, dv] = transform;
  copy.matrixAutoUpdate = false;
  copy.matrix.set(m00, m10, du, m01, m11, dv, 0, 0, 1);
  copy.needsUpdate = true;
  return copy;
}
