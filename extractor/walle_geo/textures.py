"""Textures for the level files: the diffuse bitmaps of the materials a level draws.

A PC Bitmap_Z holds a complete DDS file (formats.parse_bitmap). DXT1 and DXT5 data is kept as it is
stored, every mip level, so the viewer can hand it to the graphics card unchanged. Any other DDS
pixel format (such as luminance and alpha) is converted to 8-bit RGBA, and so is the raw format-7 kind
(16-bit luminance and alpha with no DDS header).
Rows run from the top of the image down, as in DDS; texture coordinate (0, 0) is the top left.

A PSP Bitmap_Z (bitmaps.py) holds DXT1 or DXT5 blocks with their fields in another order and no mip levels;
`decode_psp` puts each block back in the usual order, so the viewer draws PSP textures exactly as PC ones.
"""
import struct

from . import bitmaps, formats

DDS_MAGIC = b"DDS "
FORMAT_A8L8 = 7  # the Bitmap_Z link's format byte
DDS_HEADER_SIZE = 128
DDSD_MIPMAPCOUNT = 0x20000
DDPF_ALPHAPIXELS, DDPF_ALPHA, DDPF_FOURCC, DDPF_RGB, DDPF_LUMINANCE = 0x1, 0x2, 0x4, 0x40, 0x20000
BLOCK_BYTES = {b"DXT1": 8, b"DXT5": 16}


class TextureError(ValueError):
    pass


def _levels(width, height, count):
    out = []
    for _ in range(count):
        out.append((width, height))
        if width == 1 and height == 1:
            break
        width, height = max(1, width // 2), max(1, height // 2)
    return out


def _mask_shift(mask):
    if not mask:
        return 0, 0
    shift = (mask & -mask).bit_length() - 1
    return shift, (mask >> shift)


def _channel(value, mask, default):
    if not mask:
        return default
    shift, full = _mask_shift(mask)
    return ((value >> shift) & full) * 255 // full


def _to_rgba(data, width, height, bits, masks, flags):
    """One uncompressed DDS level as RGBA8. `masks` are red, green, blue, alpha."""
    size = bits // 8
    if size not in (1, 2, 3, 4) or len(data) < width * height * size:
        raise TextureError("uncompressed DDS level is too short")
    red, green, blue, alpha = masks
    luminance = bool(flags & DDPF_LUMINANCE)
    has_alpha = bool(flags & (DDPF_ALPHAPIXELS | DDPF_ALPHA))
    out = bytearray(width * height * 4)
    for i in range(width * height):
        value = int.from_bytes(data[i * size:i * size + size], "little")
        r = _channel(value, red, 0)
        if luminance:
            g = b = r
        else:
            g, b = _channel(value, green, 0), _channel(value, blue, 0)
        a = _channel(value, alpha, 255) if has_alpha else 255
        out[4 * i:4 * i + 4] = bytes((r, g, b, a))
    return bytes(out)


def decode_psp(link, body):
    """As `decode`, for the PSP build's Bitmap_Z: one level, DXT blocks in the usual order, A8L8 as RGBA8."""
    try:
        width, height, fmt, data = bitmaps.parse_bitmap(body)
    except bitmaps.BitmapError as error:
        raise TextureError(str(error))
    if len(link) < 5 or link[-3] not in formats.BITMAP_TRANSPARENCY:
        raise TextureError("bitmap link header has no known transparency")
    transparency = formats.BITMAP_TRANSPARENCY[link[-3]]
    if not width or not height:
        raise TextureError("bitmap has no size")
    if fmt == bitmaps.FORMAT_A8L8:
        rgba = _to_rgba(data, width, height, 16, (0xFF, 0, 0, 0xFF00), DDPF_LUMINANCE | DDPF_ALPHAPIXELS)
        return width, height, "rgba8", transparency, [(width, height, 0, len(rgba))], rgba
    size = 8 if fmt == bitmaps.FORMAT_DXT1 else 16
    blocks = b"".join(bitmaps.standard_block(data[i:i + size]) for i in range(0, len(data), size))
    kind = "dxt1" if fmt == bitmaps.FORMAT_DXT1 else "dxt5"
    return width, height, kind, transparency, [(width, height, 0, len(blocks))], blocks


def decode(link, body):
    """(width, height, format, transparency, levels, data) of a Bitmap_Z: `format` is dxt1, dxt5 or
    rgba8, `levels` lists (width, height, offset, size) per mip level into `data`."""
    return decode_bitmap(formats.parse_bitmap(link, body))


def decode_bitmap(bitmap):
    """`decode` for what formats.parse_bitmap returns."""
    dds = bitmap["data"]
    width, height = bitmap["width"], bitmap["height"]
    if bitmap["format"] == FORMAT_A8L8 and dds[:4] != DDS_MAGIC:
        # Raw 16-bit pixels, no DDS header and no mip levels: luminance in the low byte, alpha in the high.
        if not width or not height or len(dds) != width * height * 2:
            raise TextureError("raw A8L8 bitmap holds %d bytes, not %d" % (len(dds), width * height * 2))
        data = _to_rgba(dds, width, height, 16, (0xFF, 0, 0, 0xFF00), DDPF_LUMINANCE | DDPF_ALPHAPIXELS)
        return width, height, "rgba8", bitmap["transparency"], [(width, height, 0, len(data))], data
    if len(dds) < DDS_HEADER_SIZE or dds[:4] != DDS_MAGIC:
        raise TextureError("bitmap data is not a DDS file")
    flags, height, width = struct.unpack_from("<3I", dds, 8)
    mip_count = struct.unpack_from("<I", dds, 28)[0] if flags & DDSD_MIPMAPCOUNT else 1
    pf_flags, four_cc, bits = struct.unpack_from("<I4sI", dds, 80)
    masks = struct.unpack_from("<4I", dds, 92)
    if (width, height) != (bitmap["width"], bitmap["height"]) or not width or not height:
        raise TextureError("DDS size %dx%d differs from the bitmap's %dx%d"
                           % (width, height, bitmap["width"], bitmap["height"]))
    levels, chunks, source, offset = [], [], DDS_HEADER_SIZE, 0
    for w, h in _levels(width, height, max(1, mip_count)):
        if pf_flags & DDPF_FOURCC:
            if four_cc not in BLOCK_BYTES:
                raise TextureError("DDS format %r is not supported" % four_cc)
            size = max(1, (w + 3) // 4) * max(1, (h + 3) // 4) * BLOCK_BYTES[four_cc]
            chunk = dds[source:source + size]
            if len(chunk) != size:
                raise TextureError("DDS data ends inside mip level %dx%d" % (w, h))
            source += size
        else:
            stored = w * h * (bits // 8)
            chunk = _to_rgba(dds[source:source + stored], w, h, bits, masks, pf_flags)
            source += stored
        levels.append((w, h, offset, len(chunk)))
        chunks.append(chunk)
        offset += len(chunk)
    kind = four_cc.decode("ascii").lower() if pf_flags & DDPF_FOURCC else "rgba8"
    return width, height, kind, bitmap["transparency"], levels, b"".join(chunks)
