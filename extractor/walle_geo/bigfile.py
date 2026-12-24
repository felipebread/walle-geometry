"""Reader for the games' packs (Zouna "BigFile"): `.DPC` on PC, `.DPP` or `.DPS` on PSP. The version text says which
game and platform a pack is of (games). Reads only.

All values are little-endian.

    0x000  char[256]  version text
    0x100  u32        1 = level or data pack, 0 = cutscene pack
    0x104  u32        block count (at most 64)
    0x120  24 bytes per block: object count, padded size, data size, work offset,
                               name hash of the first object, zero
    0x800  blocks, each padded to 0x800 bytes, holding objects back to back:
               u32 data_size          bytes after this 24-byte header
               u32 link_size          size of the object's link header
               u32 decompressed_size  size of the body once decoded
               u32 compressed_size    0 = the body is stored raw, else an LZ stream (lz.py)
               u32 class_hash
               u32 name_hash
               link header, then body

A pack has no file names. An object is found by the hash of its name; when a name occurs twice
the game keeps the first one, and so does `by_name`.

The PSP packs have this layout too, with two differences: no
object is compressed, and the level flag at 0x100 is 0 in every pack. The classes are the same; what the
objects hold differs for some (the PSP Mesh_Z keeps graphics-chip vertex streams, formats.parse_mesh_psp), and
from game to game.
"""
import struct

from . import games, lz

HEADER_SIZE = 0x800
BLOCK_TABLE = 0x120
MAX_BLOCKS = 64
OBJECT_HEADER = struct.Struct("<6I")


class PackError(ValueError):
    """The file is not a pack this reader understands. The message says why."""


def read_version(path):
    """The version text at the start of a pack."""
    with open(path, "rb") as handle:
        return handle.read(0x100).split(b"\0", 1)[0].decode("latin-1", "replace")


class PackObject:
    __slots__ = ("class_hash", "name_hash", "link", "body_size", "_stored", "_compressed", "_body")

    def __init__(self, class_hash, name_hash, link, stored, compressed, body_size):
        self.class_hash = class_hash
        self.name_hash = name_hash
        self.link = link
        self.body_size = body_size
        self._stored = stored
        self._compressed = compressed
        self._body = None

    @property
    def body(self):
        """The decoded body. Compressed bodies are decoded on first use and kept."""
        if self._body is None:
            if self._compressed:
                try:
                    self._body = lz.decompress(self._stored)
                except lz.LzError as error:
                    raise PackError("object %08x: %s" % (self.name_hash, error))
                if len(self._body) != self.body_size:
                    raise PackError("object %08x decodes to the wrong size" % self.name_hash)
            else:
                self._body = bytes(self._stored)
        return self._body


class BigFile:
    def __init__(self, data):
        if len(data) < HEADER_SIZE:
            raise PackError("file is smaller than a pack header")
        self.version = bytes(data[:0x100]).split(b"\0")[0].decode("latin-1")
        self.game = games.of_version(self.version)
        if self.game is None:
            raise PackError("unsupported pack version %r" % self.version[:60])
        self.platform = self.game.platform   # "pc" or "psp"
        level_flag, block_count = struct.unpack_from("<2I", data, 0x100)
        if block_count > MAX_BLOCKS:
            raise PackError("block count %d is over the limit of %d" % (block_count, MAX_BLOCKS))
        self.is_level_pack = bool(level_flag & 1)
        self.objects = []
        self.by_name = {}
        view = memoryview(data)
        offset = HEADER_SIZE
        for block in range(block_count):
            count, padded, data_size, _work, _first, _zero = struct.unpack_from("<6I", data, BLOCK_TABLE + 24 * block)
            if offset + data_size > len(data):
                raise PackError("block %d runs past the end of the file" % block)
            position = offset
            for _ in range(count):
                if position + 24 > offset + data_size:
                    raise PackError("block %d: object header runs past the block" % block)
                size, link_size, body_size, compressed_size, class_hash, name_hash = OBJECT_HEADER.unpack_from(
                    data, position)
                end = position + 24 + size
                if link_size > size or end > offset + data_size:
                    raise PackError("block %d: object %08x has impossible sizes" % (block, name_hash))
                # The stored body is either the raw body or an LZ stream of the stated length.
                if size - link_size != (compressed_size or body_size):
                    raise PackError("block %d: object %08x: stored size does not match its header"
                                    % (block, name_hash))
                obj = PackObject(class_hash, name_hash, bytes(view[position + 24:position + 24 + link_size]),
                                 view[position + 24 + link_size:end], bool(compressed_size), body_size)
                self.objects.append(obj)
                self.by_name.setdefault(name_hash, obj)
                position = end
            if position - offset != data_size:
                raise PackError("block %d: objects do not fill the block exactly" % block)
            offset += padded

    @classmethod
    def read(cls, path):
        with open(path, "rb") as handle:
            return cls(handle.read())

    def of_class(self, class_hash):
        """Objects of a class as the game would load them, in file order: an object that repeats
        an earlier name is left out. (`objects` still lists everything in the file.)"""
        return [obj for obj in self.by_name.values() if obj.class_hash == class_hash]
