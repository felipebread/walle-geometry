"""The PSP graphics chip's (GE) vertex format and display-list words, as the PSP build of the game stores them.

The PSP build keeps each draw call of a mesh in the form the chip reads: a vertex stream, the vertex
type word that describes it, and a 4 x 4 matrix that turns the 16-bit positions back into model space.
Skinned meshes carry a small display list around their vertices; static meshes spell the same fields
out in the group header (formats.parse_mesh_psp).

Vertex type (the GE's VERTEXTYPE word), the bits used here:
    bits 0-1    texture coordinates: 0 none, 1 u8 x 2, 2 u16 x 2, 3 f32 x 2
    bits 2-4    colour: 0 none, 4 565, 5 5551, 6 4444, 7 8888 (only Toy Story 3 has them, as 4444)
    bits 5-6    normal: 0 none, 1 s8 x 3, 2 s16 x 3, 3 f32 x 3
    bits 7-8    position: 1 s8 x 3, 2 s16 x 3, 3 f32 x 3
    bits 9-10   bone weights: 0 none, 1 u8, 2 u16, 3 f32
    bits 11-12  indices (none in the game's data)
    bits 14-16  number of weights minus one
Fields come in the order weights, texture, colour, normal, position; each starts at a multiple of its
own element size, and the whole vertex is padded to the largest element size.

Display-list words (command in the top byte, argument in the low 24 bits): 0x01 vertex address,
0x04 draw (primitive type in bits 16-18, vertex count in the low 16), 0x08 jump, 0x0b return,
0x10 base, 0x12 vertex type, 0x14 origin.
"""
import struct

POSITION_DIVISOR = 32766.0   # stored s16 positions run from -32766 to 32766 over [-m, m] of the group matrix
NORMAL_UNIT = 63.0           # a stored s8 normal component of 63 is 1.0
UV_SCALE = 1.0 / 2048.0      # texture u16: (value + 1) / 2048 - 8 (the game's texture matrix undoes the GE's /32768)
UV_BIAS = 8.0

COLOUR_4444 = 6              # vertex type bits 2-4
PRIM_TRIANGLES = 3
PRIM_TRIANGLE_STRIP = 4

_SIZES = (0, 1, 2, 4)
_CODES = {1: "b", 2: "h", 3: "f"}


class GeError(ValueError):
    pass


def vertex_layout(vtype):
    """(stride, fields) for a vertex type. `fields` maps a name to (offset, struct letter, count).
    Raises GeError for a type the games' data never uses (indices, morphing, through mode)."""
    texture, colour, normal, position, weights = vtype & 3, (vtype >> 2) & 7, (vtype >> 5) & 3, (vtype >> 7) & 3, (vtype >> 9) & 3
    if 0 < colour < 4 or (vtype >> 11) & 3 or (vtype >> 18) & 7 or vtype & (1 << 23):
        raise GeError("vertex type %#x uses unknown colours, indices, morphing or through mode" % vtype)
    if position == 0:
        raise GeError("vertex type %#x has no position" % vtype)
    fields, offset, widest = {}, 0, 1

    def place(name, size, count, letter):
        nonlocal offset, widest
        offset = (offset + size - 1) // size * size
        fields[name] = (offset, letter, count)
        offset += size * count
        widest = max(widest, size)

    if weights:
        place("weights", _SIZES[weights], ((vtype >> 14) & 7) + 1, "BHf"[weights - 1])
    if texture:
        place("texture", _SIZES[texture], 2, "BHf"[texture - 1])
    if colour:
        place("colour", 4 if colour == 7 else 2, 1, "I" if colour == 7 else "H")
    if normal:
        place("normal", _SIZES[normal], 3, _CODES[normal])
    place("position", _SIZES[position], 3, _CODES[position])
    return (offset + widest - 1) // widest * widest, fields


def walk_list(words):
    """Read a group's embedded display list (bytes). Returns {vtype, vaddr, prims: [(type, count)]},
    where `vaddr` is the offset of the first vertex from the start of the list. Follows jumps (their
    argument is an offset from the start of the list) and stops at the return command."""
    found = {"vtype": None, "vaddr": None, "prims": []}
    position, steps = 0, 0
    while position + 4 <= len(words) and steps < 64:
        word = struct.unpack_from("<I", words, position)[0]
        steps += 1
        if word == 0xCDCDCDCD:     # padding the tool left uninitialised
            position += 4
            continue
        command, argument = word >> 24, word & 0xFFFFFF
        if command == 0x08:
            position = argument
            continue
        if command == 0x12:
            found["vtype"] = argument
        elif command == 0x01:
            found["vaddr"] = argument
        elif command == 0x04:
            found["prims"].append(((argument >> 16) & 7, argument & 0xFFFF))
        elif command == 0x0B:
            break
        position += 4
    return found


def decode_vertex(data, base, fields, matrix):
    """One vertex: (position in model space, (u, v) or None, unit normal or None)."""
    offset, letter, _count = fields["position"]
    x, y, z = struct.unpack_from("<3" + letter, data, base + offset)
    if letter == "h":
        x, y, z = x / POSITION_DIVISOR, y / POSITION_DIVISOR, z / POSITION_DIVISOR
    elif letter == "b":
        x, y, z = x / 127.0, y / 127.0, z / 127.0
    point = tuple(x * matrix[k] + y * matrix[4 + k] + z * matrix[8 + k] + matrix[12 + k] for k in range(3))
    uv = None
    if "texture" in fields:
        offset, letter, _count = fields["texture"]
        u, v = struct.unpack_from("<2" + letter, data, base + offset)
        uv = ((u + 1) * UV_SCALE - UV_BIAS, (v + 1) * UV_SCALE - UV_BIAS) if letter == "H" else (u, v)
    normal = None
    if "normal" in fields:
        offset, letter, _count = fields["normal"]
        nx, ny, nz = struct.unpack_from("<3" + letter, data, base + offset)
        if letter == "b":
            nx, ny, nz = nx / NORMAL_UNIT, ny / NORMAL_UNIT, nz / NORMAL_UNIT
        length = (nx * nx + ny * ny + nz * nz) ** 0.5
        normal = (nx / length, ny / length, nz / length) if length else (0.0, 0.0, 0.0)
    return point, uv, normal


def vertex_colour(data, base, fields):
    """The colour of a vertex whose type has COLOUR_4444, as 3 bytes R, G, B (red is in the low bits). Its alpha is
    full in all of the games' data."""
    value = struct.unpack_from("<H", data, base + fields["colour"][0])[0]
    return bytes(17 * (value >> shift & 15) for shift in (0, 4, 8))


def triangles(prim, first, count):
    """Triangles of one draw call over vertices first .. first+count-1, as index triples in the chip's
    own order (a strip's odd triangles are flipped, as the chip does). That order is the PC build's
    winding too: clockwise seen from the front.
    Strips are returned with their repeated joining vertices still in; the caller drops the degenerate ones."""
    out = []
    if prim == PRIM_TRIANGLES:
        for i in range(0, count - 2, 3):
            out.append((first + i, first + i + 1, first + i + 2))
    elif prim == PRIM_TRIANGLE_STRIP:
        for i in range(count - 2):
            a, b, c = first + i, first + i + 1, first + i + 2
            out.append((a, b, c) if i % 2 == 0 else (b, a, c))
    else:
        raise GeError("primitive type %d is not a triangle list or strip" % prim)
    return out
