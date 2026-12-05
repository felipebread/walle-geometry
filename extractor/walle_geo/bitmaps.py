"""Decoder for the PSP build's Bitmap_Z (textures). The level builder uses it (through textures.decode_psp)
to put the textures of PSP levels into their level files.

Body (as on the PC build, formats in the link header): u32 width, u32 height, u32 data size (0 for raw
A8L8: width x height x 2), u32 word, u8 (always 4), then the pixel data. The word's bytes are two flags
(0x95, 0), the format and the mip count (0, there are no mip levels). The link header ends with the same
format byte (u8 class 3, format, transparency, 0, 0).

    format 14   DXT1, 4 bits per pixel   (PC: 13)
    format 16   DXT5, 8 bits per pixel   (PC: 12)
    format 7    A8L8, 16 bits per pixel  (as on PC): luminance in the low byte, alpha in the high byte

The PSP stores the data linearly (no swizzle) as rows of 4 x 4 blocks, but writes each block's fields in a
different order from the usual DDS one, with the 32 index bits first:

    DXT1   [indices u32][colour 0 u16][colour 1 u16]
    DXT5   [indices u32][colour 0 u16][colour 1 u16][alpha indices, 6 bytes][alpha 0][alpha 1]

so a block read with the usual order has to have its parts moved first (`standard_block`). Colours are
RGB565; a DXT1 block with colour 0 <= colour 1 has three colours and a transparent fourth.
"""
import struct
import zlib

FORMAT_A8L8 = 7
FORMAT_DXT1 = 14
FORMAT_DXT5 = 16
HEADER = struct.Struct("<4IB")


class BitmapError(ValueError):
    pass


def parse_bitmap(body):
    """(width, height, format, pixel data) of a PSP Bitmap_Z body."""
    if len(body) < HEADER.size:
        raise BitmapError("bitmap body is too short")
    width, height, size, word, _four = HEADER.unpack_from(body, 0)
    fmt = (word >> 16) & 0xFF
    if fmt not in (FORMAT_A8L8, FORMAT_DXT1, FORMAT_DXT5):
        raise BitmapError("bitmap format %d is not one the PSP build uses" % fmt)
    if fmt == FORMAT_A8L8 and size == 0:
        size = width * height * 2
    blocks = max(1, (width + 3) // 4) * max(1, (height + 3) // 4)
    expected = {FORMAT_A8L8: width * height * 2, FORMAT_DXT1: blocks * 8, FORMAT_DXT5: blocks * 16}[fmt]
    if size != expected or len(body) != HEADER.size + size:
        raise BitmapError("a %dx%d format %d bitmap should hold %d bytes of pixels, not %d"
                          % (width, height, fmt, expected, len(body) - HEADER.size))
    return width, height, fmt, body[HEADER.size:]


def standard_block(block):
    """A PSP DXT1 or DXT5 block (8 or 16 bytes) in the usual DDS order."""
    if len(block) == 8:
        return block[4:8] + block[0:4]
    return block[14:16] + block[8:14] + block[4:8] + block[0:4]


def _rgb565(value):
    r, g, b = (value >> 11) & 31, (value >> 5) & 63, value & 31
    return (r << 3 | r >> 2, g << 2 | g >> 4, b << 3 | b >> 2)


def _colour_block(block):
    """16 RGBA pixels from a standard-order colour half (colour 0, colour 1, 2-bit indices)."""
    c0, c1, bits = struct.unpack_from("<HHI", block, 0)
    p0, p1 = _rgb565(c0), _rgb565(c1)
    if c0 > c1:
        palette = [p0 + (255,), p1 + (255,),
                   tuple((2 * a + b) // 3 for a, b in zip(p0, p1)) + (255,),
                   tuple((a + 2 * b) // 3 for a, b in zip(p0, p1)) + (255,)]
    else:
        palette = [p0 + (255,), p1 + (255,), tuple((a + b) // 2 for a, b in zip(p0, p1)) + (255,), (0, 0, 0, 0)]
    return [palette[(bits >> (2 * i)) & 3] for i in range(16)]


def _alpha_block(block):
    a0, a1 = block[0], block[1]
    bits = int.from_bytes(block[2:8], "little")
    if a0 > a1:
        table = [a0, a1] + [((7 - i) * a0 + i * a1) // 7 for i in range(1, 7)]
    else:
        table = [a0, a1] + [((5 - i) * a0 + i * a1) // 5 for i in range(1, 5)] + [0, 255]
    return [table[(bits >> (3 * i)) & 7] for i in range(16)]


def decode_rgba(width, height, fmt, data):
    """The picture as rows of (r, g, b, a) tuples."""
    rows = [[(0, 0, 0, 0)] * width for _ in range(height)]
    if fmt == FORMAT_A8L8:
        for y in range(height):
            for x in range(width):
                luminance, alpha = data[2 * (y * width + x)], data[2 * (y * width + x) + 1]
                rows[y][x] = (luminance, luminance, luminance, alpha)
        return rows
    size = 8 if fmt == FORMAT_DXT1 else 16
    blocks_wide = max(1, (width + 3) // 4)
    for index in range(len(data) // size):
        block = standard_block(data[index * size:(index + 1) * size])
        if fmt == FORMAT_DXT1:
            pixels = _colour_block(block)
        else:
            pixels = [colour[:3] + (alpha,) for colour, alpha in zip(_colour_block(block[8:]), _alpha_block(block))]
        bx, by = (index % blocks_wide) * 4, (index // blocks_wide) * 4
        for i, pixel in enumerate(pixels):
            x, y = bx + (i & 3), by + (i >> 2)
            if x < width and y < height:
                rows[y][x] = pixel
    return rows


def png_bytes(rows):
    """An 8-bit RGBA PNG of the rows."""
    height, width = len(rows), len(rows[0])
    raw = b"".join(b"\0" + bytes(value for pixel in row for value in pixel) for row in rows)

    def chunk(kind, payload):
        body = kind + payload
        return struct.pack(">I", len(payload)) + body + struct.pack(">I", zlib.crc32(body))

    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw, 6)) + chunk(b"IEND", b""))
