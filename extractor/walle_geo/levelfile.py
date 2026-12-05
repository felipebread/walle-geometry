"""The level file: one JSON document per level, as scene.build_level makes it (the viewer's levelFormat.ts
describes it field by field).

Writing is deterministic: the same pack always gives the same bytes, whichever front end
started the extraction.
"""
import base64
import json
import math
import struct

from . import LEVEL_MARKER_KEY, LEVEL_SCHEMA_VERSION

ARRAY_TYPES = {"f32": "f", "u16": "H", "u8": "B"}
# Top-level lists written one element per line, so a level file can be inspected and diffed.
LINE_PER_ITEM = ("materials", "bitmaps", "meshes", "nodes", "triggers", "splines", "markers", "collision_shapes")


def packed_array(kind, raw):
    """A bulk array: little-endian values of one type, base64-encoded."""
    size = struct.calcsize("<" + ARRAY_TYPES[kind])
    if len(raw) % size:
        raise ValueError("array bytes are not a whole number of %s values" % kind)
    return {"type": kind, "count": len(raw) // size, "data": base64.b64encode(raw).decode("ascii")}


def unpack_array(array):
    raw = base64.b64decode(array["data"])
    return struct.unpack("<%d%s" % (array["count"], ARRAY_TYPES[array["type"]]), raw)


def short_float(value):
    """The shortest decimal that still reads back as the same 32-bit float. Non-finite values
    cannot be written as JSON numbers; the caller counts them and gets 0.0."""
    if not math.isfinite(value):
        return None
    packed = struct.pack("<f", value)
    for digits in (6, 7, 8, 9):
        candidate = float("%.*g" % (digits, value))
        if struct.pack("<f", candidate) == packed:
            return candidate
    return value


def _compact(value):
    return json.dumps(value, separators=(",", ":"), allow_nan=False)


def dumps(level):
    """Serialise a level. The marker key comes first so tools can recognise the file from its head."""
    if next(iter(level)) != LEVEL_MARKER_KEY or level[LEVEL_MARKER_KEY] != LEVEL_SCHEMA_VERSION:
        raise ValueError("a level must start with the %s key" % LEVEL_MARKER_KEY)
    parts = []
    for key, value in level.items():
        if key in LINE_PER_ITEM:
            parts.append("%s:[\n%s\n]" % (_compact(key), ",\n".join(_compact(item) for item in value)))
        else:
            parts.append("%s:%s" % (_compact(key), _compact(value)))
    return ("{\n" + ",\n".join(parts) + "\n}\n").encode("utf-8")


def loads(data):
    level = json.loads(data.decode("utf-8"))
    if level.get(LEVEL_MARKER_KEY) != LEVEL_SCHEMA_VERSION:
        raise ValueError("not a level file of schema version %d" % LEVEL_SCHEMA_VERSION)
    return level
