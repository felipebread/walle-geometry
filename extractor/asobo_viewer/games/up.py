"""Up (2009), PC and PSP.

Link headers no longer list the names an object refers to; a mesh has its collision spheres and boxes in the link
header, a bitmap its size and format; the PSP build's textures have palettes. The layouts start from bff's for FUEL
(github.com/widberg/bff); the differences were worked out from the packs, and account for every byte of every mesh of
the releases they were tried with.
"""
import struct

from .. import formats, ge, textures
from ..formats import FormatError, Reader
from .base import VERSION_TAIL, OffsetGame, bitmap_transparency


def psp_pixels(data, width, height, bits, swizzled):
    """The first level of a PSP texture, row by row. Swizzled pixels come in blocks of 16 bytes x 8 rows, one block
    after the other. Rows are padded to 16 bytes, and swizzled textures to 8 rows."""
    size = width * bits // 8
    pitch = max(16, size)
    if not swizzled and len(data) < pitch * height:
        pitch = size  # a few small ones have no padding
    if len(data) < pitch * (max(8, height) if swizzled else height):
        raise textures.TextureError("bitmap data is too short (%d bytes)" % len(data))
    if not swizzled:
        return b"".join(data[y * pitch:y * pitch + size] for y in range(height))
    rows = []
    for y in range(height):
        first = y // 8 * 8 * pitch  # of the blocks this row crosses
        rows.append(b"".join(data[at:at + 16] for at in range(first + y % 8 * 16, first + 8 * pitch, 128))[:size])
    return b"".join(rows)


class Up(OffsetGame):
    name = "Up"
    suffix = ".UP"
    versions = {"pc": "v1.530.62.09" + VERSION_TAIL, "psp": "v1.530.62.01" + VERSION_TAIL}
    missions_by_chapter = True
    node_user_define = 6
    node_sphere = 0x78
    material_masks = (0x2C, 0x3C)
    material_bitmaps = 136
    OBJECT_LINK_SIZE = 4 + formats.OBJECT_LINK_TAIL
    GROUP = struct.Struct("<5I2H5IHh")
    DXT = {14: ("dxt1", 8), 16: ("dxt5", 16)}  # bitmap formats: kind, bytes per block of 4 x 4 pixels
    PALETTE_BITS = {1: 4, 2: 8}                # on PSP, with 8-bit R, G, B, A colours
    A8L8 = textures.FORMAT_A8L8

    def parse_link(self, link):
        """u32 link name. A placeable object adds `u32 data_name` and the 90-byte block WALL-E's have, and a Mesh_Z
        its collision spheres and boxes (`more`, which parse_mesh reads)."""
        out = {"link_name": struct.unpack_from("<I", link, 0)[0], "links": []}
        if len(link) >= self.OBJECT_LINK_SIZE:
            out["sphere"] = list(struct.unpack_from("<4f", link, 8))
            out["object_flags"], out["object_type"] = struct.unpack_from("<IH", link, 92)
            out["more"] = link[self.OBJECT_LINK_SIZE:]
        return out

    def _mesh_link_start(self, reader):
        if self.platform == "pc":
            reader.names()   # materials, listed in the body too
            reader.take(12)  # fade distances
        else:
            reader.take(8)

    @staticmethod
    def _mesh_start(reader):
        """Legacy point and strip data, all empty on static meshes."""
        for size in (12, 16, 8, 12):
            reader.skip_array(size)

    def parse_mesh(self, link, body):
        reader = Reader(body)
        self._mesh_start(reader)
        for _ in range(reader.u32()):
            reader.take(2 * reader.u32() + 8)
        for _ in range(reader.u32()):
            reader.skip_array(8)
        mesh = {"material_names": reader.names()}
        more = Reader(link.get("more", b""))
        self._mesh_link_start(more)
        mesh["collision"] = {"spheres": formats._spheres(more), "boxes": formats._boxes(more)}
        reader.skip_array(formats.TREE_NODE.size)
        mesh["collision"]["triangles"] = formats._records(reader, formats.TRIANGLE)
        reader.skip_array(32)
        try:
            return self._mesh_buffers(reader, link, mesh)
        except ge.GeError as error:
            raise FormatError(str(error))

    def _mesh_buffers(self, reader, link, mesh):
        if self.platform == "psp":
            mesh["collision"]["vectors"] = formats._records(reader, formats.SHORT_VECTOR)
            reader.skip_array(2)  # texture coordinates and normals, which the groups hold too
            reader.skip_array(1)
            return formats._psp_groups(reader, link, mesh)
        formats._mesh_vertex_and_index_buffers(reader, mesh)
        reader.skip_array(60)     # quads
        mesh["groups"] = []
        for _ in range(reader.u32()):
            (vb, ib, _quad, _quads, flags, _first, _last, vertex_count, first_index, face_count, _zero, _base, _stride,
             material) = self.GROUP.unpack(reader.take(self.GROUP.size))
            reader.skip_array(28)
            mesh["groups"].append({"vb": vb, "ib": ib, "flags": flags, "vertex_count": vertex_count,
                                   "first_index": first_index, "face_count": face_count, "material": material})
        mesh["collision"]["vectors"] = formats._records(reader, formats.SHORT_VECTOR)
        return mesh

    def parse_skin(self, body):
        reader = Reader(body)
        meshes, groups = reader.names(), []
        if self.platform == "pc":
            reader.take(20)  # 4 x u32 0, f32 1.5
            size = 4 + reader.u32()  # names of a part: its material, 3 more, then bones
            groups = [[struct.unpack("<%dI" % size, reader.take(4 * size))[0] for _part in range(reader.u32())]
                      for _mesh in range(reader.u32())]
        return meshes, groups

    @staticmethod
    def parse_surface(body):
        reader = Reader(body)
        points = reader.vectors()
        for size in (16, 32, 32):
            reader.skip_array(size)
        return formats._surface_patches(reader, points)

    def parse_lod(self, obj):
        reader = Reader(obj.body)
        spheres, boxes = formats._spheres(reader), formats._boxes(reader)
        reader.take(12)  # fade distances
        names = reader.names()
        reader.u32()
        for _ in range(2):
            if reader.u32():
                reader.skip_array(8)
        return {"names": names, "user_define": reader.u32(), "spheres": spheres, "boxes": boxes}

    def material_anim_links(self, obj):
        return struct.unpack_from("<I", obj.body, len(obj.body) - 9)  # before f32 duration, u8 flags

    def decode_bitmap(self, link, body):
        """The link header is u32 link name, u16 class, u32 width, height and size, u8 flags (0x40: swizzled), 7 bytes,
        u8 format, u8 mip count (without the first level), 2 bytes, u8 format again and u8 transparency, then, on PSP,
        the palette. The body holds only the pixels."""
        if len(link) < 32:
            raise FormatError("bitmap link header is too short")
        width, height = struct.unpack_from("<2I", link, 6)
        fmt, mips = link[26:28]
        transparency, swizzled = bitmap_transparency(link[31]), link[18] & 0x40
        if fmt == self.A8L8:
            data = (psp_pixels(body, width, height, 16, swizzled) if self.platform == "psp"
                    else body[:width * height * 2])
            return textures.decode_bitmap({"width": width, "height": height, "format": fmt, "data": data,
                                           "transparency": transparency})
        if self.platform == "psp" and fmt in self.PALETTE_BITS:
            bits, palette = self.PALETTE_BITS[fmt], [link[at:at + 4] for at in range(32, len(link), 4)]
            if len(palette) != 1 << bits:
                raise textures.TextureError("bitmap palette has %d colours" % len(palette))
            data = psp_pixels(body, width, height, bits, swizzled)
            if bits == 4:  # the low half of a byte is the left pixel
                data = bytes(index for pair in data for index in (pair & 15, pair >> 4))
            rgba = b"".join(palette[index] for index in data)
            return width, height, "rgba8", transparency, [(width, height, 0, len(rgba))], rgba
        if fmt not in self.DXT:
            raise textures.TextureError("bitmap format %d is not supported" % fmt)
        kind, block = self.DXT[fmt]
        levels, offset = [], 0
        for w, h in textures._levels(width, height, mips + 1):
            size = max(1, (w + 3) // 4) * max(1, (h + 3) // 4) * block
            levels.append((w, h, offset, size))
            offset += size
        if offset != len(body):
            raise textures.TextureError("bitmap data is %d bytes, not %d" % (len(body), offset))
        return width, height, kind, transparency, levels, body

    # As in the game's text file, with its line breaks (~) as spaces. A chapter can have two packs. Order: the
    # chapters, then the challenges and the multiplayer games.
    TITLES = (
        ("FLATS_1", ("Chapter 01: Crash Landing",)),
        ("FLATS_2", ("Chapter 01: Crash Landing",)),
        ("RAFTF", ("Chapter 02: Rowing Buddies",)),
        ("JUNGL_1", ("Chapter 03: Welcome to the Jungle",)),
        ("JUNGL_2", ("Chapter 04: Jungle Traps",)),
        ("JUNGL_3", ("Chapter 05: A snipe snared",)),
        ("CHASEBJ", ("Chapter 06: Tally Ho!",)),
        ("BOSSBJ", ("Chapter 07: Ambush",)),
        ("HOFLY_1", ("Chapter 08: House Bound",)),
        ("LANDI_1", ("Chapter 09: The voice",)),
        ("LANDI_3", ("Chapter 10: A New Master",)),
        ("LANDI_4", ("Chapter 11: Where the water falls twice",)),
        ("RAFTR", ("Chapter 12: River Rafting",)),
        ("BOSSRG", ("Chapter 13: Never, Never, Never!",)),
        ("HOFLY_2", ("Chapter 14: Up-lift",)),
        ("CANYO_1", ("Chapter 15: The Way through the Wind",)),
        ("CANYO_2", ("Chapter 16: Reunion",)),
        ("CANYO_3", ("Chapter 17: Fetch!",)),
        ("RAFTC", ("Chapter 18: River Pursuit",)),
        ("CANYO_4", ("Chapter 19: Fetch part 2",)),
        ("CHASECAN", ("Chapter 20: The Spirit of Adventure",)),
        ("BOSSCA", ("Chapter 21: Dogs fight better than People",)),
        ("HOFLY_3", ("Chapter 22: Hunting Down the Spirit Of Adventure",)),
        ("DIRIG_1", ("Chapter 23: Release Russell",)),
        ("DIRIG_2", ("Chapter 24: Operation Free Bird",)),
        ("DIRIG_3", ("Chapter 25: Adventure is here",)),
        ("CHASEDI", ("Chapter 26: The Muntz bunch",)),
        ("BOSSEND", ("Chapter 27: Skies over Paradise",)),
        ("CHTRUNK1", ("Trunk crossing Jungle",)),
        ("CHTRUNK2", ("Trunk crossing Rock Garden",)),
        ("CHTRUNK3", ("Trunk crossing Canyon",)),
        ("CHROPE1", ("Rope climbing Jungle",)),
        ("CHROPE2", ("Rope climbing Rock Garden",)),
        ("CHROPE3", ("Rope climbing Canyon",)),
        ("MULTTUG", ("Tug of War",)),
        ("MULTBALL", ("Biplane Balloon Bash",)),
        ("MULTRAFT", ("Raft Race",)),
        ("MULTDOG", ("Biplane Battle",)),
        ("MULTBUG", ("Bug Competition",)),
    )
