"""Decoders for the object classes the extractor reads.

Collision: a Mesh_Z holds collision triangles over 16-bit vertices, a box tree over them, and
collision spheres and boxes; a Lod_Z holds spheres and boxes too. Each piece has a mask word that
decides which of the game's collision tests can hit it.
"""
import struct

from . import ge

U32 = struct.Struct("<I")


class FormatError(ValueError):
    pass


class Reader:
    def __init__(self, data):
        self.data = data
        self.pos = 0

    def u32(self):
        if self.pos + 4 > len(self.data):
            raise FormatError("read past the end of the object")
        value = U32.unpack_from(self.data, self.pos)[0]
        self.pos += 4
        return value

    def take(self, size):
        end = self.pos + size
        if end > len(self.data):
            raise FormatError("read past the end of the object")
        chunk = self.data[self.pos:end]
        self.pos = end
        return chunk

    def skip_array(self, element_size):
        """Skip a `u32 count` + count elements array and return the count."""
        count = self.u32()
        self.take(count * element_size)
        return count

    def names(self):
        count = self.u32()
        return list(struct.unpack("<%dI" % count, self.take(4 * count)))

    def vectors(self):
        """A `u32 count` + count Vec3f array."""
        return list(struct.iter_unpack("<3f", self.take(12 * self.u32())))


# --------------------------------------------------------------------------- link headers
OBJECT_LINK_TAIL = 4 + 90


def parse_link(link):
    """Link header: `u32 link_name`, then a list of the names the object refers to.

    Placeable objects (meshes, volumes, lights, ...) add `u32 data_name` and a 90-byte block:
    bounding sphere (centre xyz, radius), a 16-float oriented box, a float, `u32 object_flags`,
    `u16 object_type`. They are recognised by that fixed-size tail.
    """
    reader = Reader(link)
    out = {"link_name": reader.u32(), "links": reader.names()}
    if len(link) - reader.pos == OBJECT_LINK_TAIL:
        out["data_name"] = reader.u32()
        block = reader.take(90)
        out["sphere"] = list(struct.unpack_from("<4f", block, 0))
        out["object_flags"] = struct.unpack_from("<I", block, 84)[0]
        out["object_type"] = struct.unpack_from("<H", block, 88)[0]
    return out


# --------------------------------------------------------------------------- Node_Z
NODE_BODY_SIZE = 390
NODE_PARENT = 0       # index into the 9 name slots at the start of the body
NODE_OBJECT = 4
NODE_USER_DEFINE = 5  # UserDefine_Z property text of the node, or 0
NODE_WORLD_SPHERE_OFFSET = 0x114
NODE_WORLD_OFFSET = 0x134


def parse_node(body):
    """Scene-graph node: 9 name slots, then cached and local transforms.

    `world` is the node's world matrix as the game stores it: 16 floats, row vectors
    (p' = p x M), translation in elements 12 to 14.
    """
    if len(body) < NODE_WORLD_OFFSET + 64:
        raise FormatError("node body is %d bytes, expected %d" % (len(body), NODE_BODY_SIZE))
    names = struct.unpack_from("<9I", body, 0)
    return {
        "parent": names[NODE_PARENT],
        "object": names[NODE_OBJECT],
        "user_define": names[NODE_USER_DEFINE],
        "names": names,
        "world_sphere": struct.unpack_from("<4f", body, NODE_WORLD_SPHERE_OFFSET),  # centre xyz, radius
        "world": struct.unpack_from("<16f", body, NODE_WORLD_OFFSET),
    }


# --------------------------------------------------------------------------- UserDefine_Z
def parse_userdefine(body):
    """Property text: `u32 length` + text, CR/LF-separated `KEY value` lines. Returns the lines."""
    if len(body) < 4:
        raise FormatError("property text body is too short")
    length = U32.unpack_from(body, 0)[0]
    if 4 + length > len(body):
        raise FormatError("property text runs past the end of the object")
    text = bytes(body[4:4 + length]).decode("latin-1")
    return [line.strip() for line in text.splitlines() if line.strip()]


# --------------------------------------------------------------------------- CollisionVol_Z
VOLUME_BOX = struct.Struct("<16f16f")  # box matrix, then its inverse (row vectors)


def parse_collision_volume(body):
    """Trigger and collision volume.

    A volume is one or more boxes. Each box is the unit cube [-0.5, 0.5]^3 transformed by its
    matrix (row vectors), in the space of the node that places the volume; the boxes agree with the
    bounding sphere in the link header.
    Then come two u32 (+0x80: small flags; +0x84: always 0), 12 u32 and 12 f32 (mostly zero),
    two u32 lists, and two u32 (+0xf8, a name-like hash; +0xfc, always 0).
    """
    reader = Reader(body)
    boxes = [VOLUME_BOX.unpack(reader.take(VOLUME_BOX.size))[:16] for _ in range(reader.u32())]
    flags = reader.u32()
    reader.take(4 + 48 + 48)
    reader.skip_array(4)
    reader.skip_array(4)
    reader.take(8)
    if reader.pos != len(body):
        raise FormatError("collision volume has %d unread bytes" % (len(body) - reader.pos))
    return {"boxes": boxes, "flags": flags}


# --------------------------------------------------------------------------- Material_Z
MATERIAL_PARAMS_SIZE = 0x91
MATERIAL_EMISSION = 16  # f32 R, G, B after the diffuse colour (bff's name): light the material gives off itself


MATERIAL_COLLISION_MASK = 0x84  # the mask the game's surface and mesh tests read
# Texture coordinate transform (names after ImZouna's FUEL pattern: t_matrix_top_left, _bottom_right,
# t_matrix_offset): a 2 x 2 matrix in rows at 0x20 and 0x30, and an offset at 0x40, for row vectors:
# (u', v') = (u, v) x M + offset. Usually the identity.
MATERIAL_UV_ROWS = (0x20, 0x30)
MATERIAL_UV_OFFSET = 0x40
# Render flags (bff: the second of three flag words from 0x84). Inferred from the level
# materials: 0x20 drawn transparent (every material with diffuse alpha below 1 has it), 0x40 alpha test
# (on one-bit-alpha bitmaps), 0x1000 additive (with 0x20, on textures far darker than the rest).
MATERIAL_RENDER_FLAGS = 0x88


def parse_material(body):
    if len(body) < MATERIAL_PARAMS_SIZE + 32:
        raise FormatError("material body is too short")
    return {
        "diffuse": struct.unpack_from("<4f", body, 0),
        "emission": struct.unpack_from("<3f", body, MATERIAL_EMISSION),
        "collision_mask": U32.unpack_from(body, MATERIAL_COLLISION_MASK)[0],
        "render_flags": U32.unpack_from(body, MATERIAL_RENDER_FLAGS)[0],
        "uv_transform": (struct.unpack_from("<2f", body, MATERIAL_UV_ROWS[0])
                         + struct.unpack_from("<2f", body, MATERIAL_UV_ROWS[1])
                         + struct.unpack_from("<2f", body, MATERIAL_UV_OFFSET)),
        "bitmaps": struct.unpack_from("<8I", body, MATERIAL_PARAMS_SIZE),  # slot 0 is the diffuse texture
    }


# --------------------------------------------------------------------------- Bitmap_Z
BITMAP_HEADER = struct.Struct("<4IB")
BITMAP_TRANSPARENCY = {0: "opaque", 1: "cutout", 2: "blend"}  # ImZouna BmTransp: none, one-bit, full


def parse_bitmap(link, body):
    """A texture. The body is u32 width, u32 height, u32 data size, u32 word, u8 (4), then the data:
    on PC a complete DDS file. The link header ends with u8 class, u8 format, u8 transparency, 0, 0;
    transparency 0 is none, 1 one-bit alpha (drawn with an alpha test), 2 full alpha (blended)."""
    if len(link) < 5 or len(body) < BITMAP_HEADER.size:
        raise FormatError("bitmap is too short")
    width, height, size, _word, _four = BITMAP_HEADER.unpack_from(body, 0)
    transparency = link[-3]
    if transparency not in BITMAP_TRANSPARENCY:
        raise FormatError("bitmap transparency %d is not known" % transparency)
    data = body[BITMAP_HEADER.size:]
    if size and len(data) != size:
        raise FormatError("bitmap data is %d bytes, its header says %d" % (len(data), size))
    return {"width": width, "height": height, "format": link[-4],
            "transparency": BITMAP_TRANSPARENCY[transparency], "data": data}


# --------------------------------------------------------------------------- Mesh_Z
FLAG_SKINNED_LAYOUT = 0x02   # also adds a u32 per legacy strip
FLAG_INVISIBLE = 0x80        # shadow or volume mesh; its 48-byte vertices are three vec3
GROUP = struct.Struct("<IIIIHHIIIIIHh")
SPHERE = struct.Struct("<4fII")      # centre xyz, radius, mask, name
BOX = struct.Struct("<16fII")        # oriented box (see box_matrix), mask, name
TRIANGLE = struct.Struct("<4H")      # vertex indices a, b, c and the material slot of the mesh
TREE_NODE = struct.Struct("<3f2H3f2H")  # min, children (1-based, 0 0 = leaf), max, leaf: first, count
SHORT_VECTOR = struct.Struct("<3h")
COLLISION_SCALE = 1.0 / 1024.0       # collision vertices are i16 / 1024, in the mesh's own space


def box_matrix(values):
    """The 16 numbers of a stored oriented box (rows: axis x + centre x, axis y + centre y, axis z +
    centre z, half extents + radius) as the row-vector matrix that maps the unit cube [-0.5, 0.5]^3
    onto the box."""
    out = []
    for axis in range(3):
        size = 2.0 * values[12 + axis]
        out.extend((values[4 * axis] * size, values[4 * axis + 1] * size, values[4 * axis + 2] * size, 0.0))
    out.extend((values[3], values[7], values[11], 1.0))
    return out


def _spheres(reader):
    count = reader.u32()
    return [{"sphere": values[:4], "mask": values[4]}
            for values in (SPHERE.unpack(reader.take(SPHERE.size)) for _ in range(count))]


def _boxes(reader):
    count = reader.u32()
    return [{"box": values[:16], "mask": values[16]}
            for values in (BOX.unpack(reader.take(BOX.size)) for _ in range(count))]


def _records(reader, layout):
    count = reader.u32()
    data = reader.take(count * layout.size)
    return [layout.unpack_from(data, i * layout.size) for i in range(count)]


def _mesh_prefix(reader, link):
    """The part of a Mesh_Z body that PC and PSP builds share: legacy point and strip data, the material
    names and the collision arrays. Leaves the reader at the render data."""
    for size in (12, 16, 4, 8, 12):        # legacy point and strip data
        reader.skip_array(size)
    return _mesh_materials_and_collision(reader, link)


def _mesh_materials_and_collision(reader, link):
    strips = reader.u32()
    for _ in range(strips):
        reader.take(2 * reader.u32() + 8)
    if link.get("object_flags", 0) & FLAG_SKINNED_LAYOUT:
        reader.take(4 * strips)
    for _ in range(reader.u32()):
        reader.take(8 * reader.u32())
    mesh = {"material_names": reader.names()}
    reader.take(24)
    # Collision. Triangles index the short vectors; the tree's
    # leaves cover every triangle once. Skinned meshes carry short vectors at another scale (1/4096)
    # and no triangles; the game's mesh tests skip skinned meshes, so those vectors are not collision.
    mesh["collision"] = {
        "spheres": _spheres(reader),
        "boxes": _boxes(reader),
        "records44": reader.skip_array(44),
        "triangles": _records(reader, TRIANGLE),
        "tree": _records(reader, TREE_NODE),
        "vectors": _records(reader, SHORT_VECTOR),
        "records32": reader.skip_array(32),
    }
    return mesh


def _mesh_vertex_and_index_buffers(reader, mesh):
    mesh["vertex_buffers"] = []
    for _ in range(reader.u32()):
        count, stride, _flags = struct.unpack("<3I", reader.take(12))
        if stride < 12:  # every layout starts with a 12-byte position
            raise FormatError("vertex stride %d is too small to hold a position" % stride)
        mesh["vertex_buffers"].append({"count": count, "stride": stride, "data": reader.take(count * stride)})
    mesh["index_buffers"] = []
    for _ in range(reader.u32()):
        count, _flags = struct.unpack("<2I", reader.take(8))
        mesh["index_buffers"].append({"count": count, "data": reader.take(count * 2)})


def parse_mesh(link, body):
    """Render geometry of a Mesh_Z: material names, vertex buffers, index buffers and groups.

    A group draws `face_count` triangles: 3 x face_count u16 indices from index buffer `ib`,
    starting at `first_index`. The indices are absolute within vertex buffer `vb`. Seen from
    the front (the side the normal points to) a triangle's vertices run clockwise.
    Vertex layouts by stride: 36 static, 48 one bone, 60 four bones (position f32 x 3 at 0;
    tangent at 12 and normal at 16, each u8 x 4 in D3D colour byte order, so z, y, x, w, with
    c/255*2-1 per component), 24 (position, f32 normal at 12). With FLAG_INVISIBLE a 48-byte
    vertex is three vec3 and only the first, the position, is used.
    Coordinates are right-handed with Y up.
    """
    reader = Reader(body)
    mesh = _mesh_prefix(reader, link)
    _mesh_vertex_and_index_buffers(reader, mesh)
    mesh["groups"] = []
    for _ in range(reader.u32()):
        (vb, ib, _quad, flags, _min_vertex, _vb_end, vertex_count, first_index, face_count, _zero, _base,
         _stride, material) = GROUP.unpack(reader.take(44))
        mesh["groups"].append({"vb": vb, "ib": ib, "flags": flags, "vertex_count": vertex_count,
                               "first_index": first_index, "face_count": face_count, "material": material})
    return mesh


# --------------------------------------------------------------------------- Mesh_Z, PSP build
PSP_GROUP_HEADER = struct.Struct("<8I2H")   # size, 0, 4 words, 4 words, then (vertex count, primitive) of a static group
PSP_STATIC_PRIMITIVE = 1                    # in a static group's header: a triangle strip


def _psp_draws(group_bytes, header, skinned):
    """(vertex type, [(primitive, first vertex byte offset, vertex count)], data) of one PSP group."""
    if skinned:
        found = ge.walk_list(group_bytes)
        if found["vtype"] is None or not found["prims"]:
            return None, [], group_bytes            # an empty group: only origin and return words
        if found["vaddr"] is None:
            raise FormatError("a PSP display list draws without a vertex address")
        draws, at = [], found["vaddr"]
        stride = ge.vertex_layout(found["vtype"])[0]
        for prim, count in found["prims"]:
            draws.append((prim, at, count))
            at += count * stride
        return found["vtype"], draws, group_bytes
    vtype, count, primitive = header[7], header[8], header[9]
    if primitive != PSP_STATIC_PRIMITIVE:
        raise FormatError("a PSP group draws primitive %d, expected a strip" % primitive)
    return vtype, [(ge.PRIM_TRIANGLE_STRIP, 0, count)], group_bytes


def parse_mesh_psp(link, body):
    """Render geometry of a Mesh_Z in the PSP build (see `_parse_mesh_psp`). A vertex or primitive type
    the game's data never uses is a FormatError, like any other body the decoder cannot follow."""
    try:
        return _parse_mesh_psp(link, body)
    except ge.GeError as error:
        raise FormatError(str(error))


def _parse_mesh_psp(link, body):
    """Render geometry of a Mesh_Z in the PSP build, returned in the shape parse_mesh gives (see below).

    After the shared prefix (the collision arrays are the same as the PC build's) the PC build's six
    buffer counts are all 0. Then come DA<u16> and DA<u8>, which repeat the texture coordinates (1/1024)
    and normals the vertex streams carry (not needed), and DA of groups, one per draw. A group is 36
    header bytes, a 4 x 4 matrix, and `size` bytes of data. Last, DA<u32>: the material slot of each
    group or, in a skinned mesh, the link name of its material (`material_name`, see parse_skin). A static group's header holds the vertex type and the vertex count, and its data is the
    vertex stream, padded to 8 bytes; a skinned group (object flag 0x02) carries a display list around
    the stream instead (ge.py). Positions are s16: `s16 / 32766` scaled by the matrix diagonal and moved
    by its translation row, in the mesh's own space. Strips are cut into triangles, joining vertices
    (repeated points) are dropped, and identical vertices are merged.

    Returns the dict of parse_mesh, except that every vertex buffer holds `positions` and `normals` as
    little-endian f32 bytes (and `uvs` for static groups) instead of a raw stream, `skinned` is set for
    streams with bone weights, and the index buffers hold triangle lists. One buffer pair per group.
    """
    reader = Reader(body)
    mesh = _mesh_prefix(reader, link)
    if any(reader.u32() for _ in range(6)):
        raise FormatError("a PSP mesh has PC-style vertex buffers")
    reader.take(2 * reader.u32())
    reader.take(reader.u32())
    return _psp_groups(reader, link, mesh)


def _psp_groups(reader, link, mesh):
    """The end of a PSP Mesh_Z body: its groups and their material slots, added to `mesh`."""
    body = reader.data
    skinned = bool(link.get("object_flags", 0) & FLAG_SKINNED_LAYOUT)
    raw_groups = []
    for _ in range(reader.u32()):
        start = reader.pos
        header = PSP_GROUP_HEADER.unpack(reader.take(PSP_GROUP_HEADER.size))
        matrix = struct.unpack("<16f", reader.take(64))
        data = reader.take(header[0])
        raw_groups.append((header, matrix, data, start))
    slots = [reader.u32() for _ in range(reader.u32())]
    if reader.pos != len(body):
        raise FormatError("a PSP mesh has %d unread bytes" % (len(body) - reader.pos))
    if len(slots) != len(raw_groups):
        raise FormatError("a PSP mesh has %d groups and %d material slots" % (len(raw_groups), len(slots)))
    mesh["vertex_buffers"], mesh["index_buffers"], mesh["groups"] = [], [], []
    for (header, matrix, data, _start), slot in zip(raw_groups, slots):
        vtype, draws, stream = _psp_draws(data, header, skinned)
        if vtype is None:
            continue
        stride, fields = ge.vertex_layout(vtype)
        coloured = (vtype >> 2) & 7 == ge.COLOUR_4444
        unique, order, positions, normals, uvs, colours, triangles = {}, [], [], [], [], bytearray(), []
        raw_order = []
        for prim, offset, count in draws:
            if offset + count * stride > len(stream):
                raise FormatError("a PSP draw call runs past its vertex data")
            first = len(raw_order)
            raw_order.extend(stream[offset + k * stride:offset + (k + 1) * stride] for k in range(count))
            triangles.extend(ge.triangles(prim, first, count))
        for record in raw_order:
            key = bytes(record)
            if key not in unique:
                point, uv, normal = ge.decode_vertex(record, 0, fields, matrix)
                unique[key] = len(order)
                order.append(key)
                positions.extend(point)
                normals.extend(normal if normal else (0.0, 0.0, 0.0))
                if uv:
                    uvs.extend(uv)
                if coloured:
                    colours += ge.vertex_colour(record, 0, fields)
        remap = [unique[bytes(record)] for record in raw_order]
        indices = []
        for a, b, c in triangles:
            a, b, c = remap[a], remap[b], remap[c]
            if a != b and b != c and a != c:
                indices.extend((a, b, c))
        if not indices:
            continue
        if len(order) > 0xFFFF:
            raise FormatError("a PSP group has %d vertices; indices are 16 bits" % len(order))
        buffer = {"count": len(order), "positions": struct.pack("<%df" % len(positions), *positions)}
        if "normal" in fields:
            buffer["normals"] = struct.pack("<%df" % len(normals), *normals)
        if uvs:
            buffer["uvs"] = struct.pack("<%df" % len(uvs), *uvs)
        if coloured:
            buffer["colours"] = bytes(colours)
        if "weights" in fields:
            buffer["skinned"] = True
        mesh["groups"].append({"vb": len(mesh["vertex_buffers"]), "ib": len(mesh["index_buffers"]), "flags": 0,
                               "vertex_count": len(order), "first_index": 0, "face_count": len(indices) // 3,
                               "material": slot if not skinned and slot < len(mesh["material_names"]) else -1})
        if skinned:
            mesh["groups"][-1]["material_name"] = slot
        mesh["vertex_buffers"].append(buffer)
        mesh["index_buffers"].append({"count": len(indices), "data": struct.pack("<%dH" % len(indices), *indices)})
    return mesh


# --------------------------------------------------------------------------- Lod_Z, Skin_Z
def parse_lod(body):
    """Level-of-detail object (field names after ImZouna's FUEL pattern): u32 (when not 0, 28 more
    bytes follow), DA<24 B> spheres, DA<72 B> boxes, 16 bytes of fade distances (12 in FUEL),
    DA<Name> of the meshes, skins or particles it shows, u32 0, two optional maps (u8 flag, then u32 n and n x
    (u32 key, Name)) of animations and sounds, and the Name of its property text."""
    reader = Reader(body)
    if reader.u32():
        reader.take(28)  # present when the first u32 is not 0 (e.g. a sphere and a name); seen on a few LODs
    spheres = _spheres(reader)   # collision spheres and boxes, in the LOD's space
    boxes = _boxes(reader)
    reader.take(16)
    names = reader.names()
    reader.u32()
    for _ in range(2):
        if reader.take(1)[0]:
            reader.skip_array(8)
    user_define = reader.u32()
    if reader.pos != len(body):
        raise FormatError("LOD object has %d unread bytes" % (len(body) - reader.pos))
    return {"names": names, "user_define": user_define, "spheres": spheres, "boxes": boxes}


def parse_skin(body, materials=True):
    """What a Skin_Z says about drawing its rest pose: the names of the Mesh_Z objects it deforms and, for each of
    them, the material name of each of its groups. That is the link name of a Material_Z the mesh lists, not the
    name the pack knows it by. The PSP build has the first part only (`materials` False), as its meshes hold the
    material names (parse_mesh_psp). Layout: bff's, github.com/widberg/bff."""
    reader = Reader(body)
    meshes, groups = reader.names(), []
    if materials:
        reader.skip_array(8)
        for _bone in range(reader.u32()):
            reader.u32()
            for _blend in range(reader.u32()):
                reader.take(2)
                reader.skip_array(8)
                reader.skip_array(8)
        if reader.take(1)[0]:  # class ids of animations and sounds
            reader.skip_array(8)
            reader.skip_array(8)
        reader.u32()
        for _mesh in range(reader.u32()):
            names = []
            for _part in range(reader.u32()):
                names.append(struct.unpack_from("<I", reader.take(40))[0])  # then 7 bones and an empty array
                reader.skip_array(8)
            groups.append(names)
    return meshes, groups


# --------------------------------------------------------------------------- Surface_Z
SURFACE_PATCH_SIZE = 176
SURFACE_EDGE = struct.Struct("<4H")
SURFACE_PATCH_COLOURS = 136  # 4 x u16: indices into the surface's colours, corners in the same order
SURFACE_PATCH_UVS = 152  # first of the 8 u16 texture coordinate indices of a patch


def parse_surface(body):
    """Patch surface (names after ImZouna's FUEL pattern).

    `points` are Vec3f. Each edge is a cubic Bezier curve: point indices P0, P1 (end points) and
    T0, T1 (control points, T0 next to P0). Each patch names 4 edges, in the order bottom (P00 to
    P10), right (P10 to P11), top (P01 to P11), left (P00 to P01); the curves bound the patch.
    `uvs` is the surface's list of texture coordinates (Vec2f, shared and de-duplicated). Each patch
    has 8 indices into it (bff's `displacement_indices`, patch bytes 152 to 167): the first four are
    the diffuse coordinates of its corners P00, P10, P11, P01 (the order is inferred from where
    neighbouring patches meet), the last four a second set in an atlas, probably for a light map.
    `colours` is the surface's list of vertex colours (R, G, B as f32 from 0 to 1). A patch names one for
    each corner in `colour_indices` (bff's `color_indices`), in the same order; Up's code blends them over
    the patch. Only Up and Toy Story 3 have any that are not white.
    The other arrays after the edges (normals, a draw table, a collision index) are skipped.
    """
    reader = Reader(body)
    points = reader.vectors()
    reader.skip_array(16)
    reader.skip_array(4)
    reader.skip_array(32)
    reader.skip_array(32)
    return _surface_patches(reader, points)


def _surface_patches(reader, points):
    body, patches = reader.data, []
    for _ in range(reader.u32()):
        record = reader.take(SURFACE_PATCH_SIZE)
        flags, _unknown, *edges = struct.unpack_from("<6H", record, 0)
        # The last word names the patch's MaterialAnim_Z; the game resolves it to the material whose
        # mask its surface tests read.
        patches.append({"flags": flags, "edges": edges,
                        "colour_indices": struct.unpack_from("<4H", record, SURFACE_PATCH_COLOURS),
                        "uv_indices": struct.unpack_from("<4H", record, SURFACE_PATCH_UVS),
                        "material_anim": U32.unpack_from(record, SURFACE_PATCH_SIZE - 4)[0]})
    edges = [SURFACE_EDGE.unpack(reader.take(8)) for _ in range(reader.u32())]
    reader.skip_array(12)
    colours = reader.vectors()
    count = reader.u32()
    uvs = [struct.unpack_from("<2f", body, reader.pos + 8 * i) for i in range(count)]
    reader.take(8 * count)
    for size in (2, 32):
        reader.skip_array(size)
    reader.take(1)  # collision index follows when this flag is set; not needed to draw
    return {"points": points, "patches": patches, "edges": edges, "uvs": uvs, "colours": colours}


# --------------------------------------------------------------------------- Spline_Z
def parse_spline(body):
    """Spline: DA<Vec3f> points, DA<240 B> segments, 5 x u32."""
    reader = Reader(body)
    count = reader.u32()
    points = [struct.unpack_from("<3f", body, reader.pos + 12 * i) for i in range(count)]
    reader.take(12 * count)
    segments = reader.skip_array(240)
    reader.take(20)
    if reader.pos != len(body):
        raise FormatError("spline has %d unread bytes" % (len(body) - reader.pos))
    return {"points": points, "segments": segments}
