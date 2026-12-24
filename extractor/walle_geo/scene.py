"""Turns one level pack into a level: nodes with world matrices, the meshes they place, materials.

Drawn: meshes, LODs, skins, surfaces, splines and markers, with the diffuse textures of their
materials and their texture coordinates; trigger zones (collision volumes as boxes,
and nodes tied to a mission or cutscene by their property text); and the collision layer: mesh
collision triangles, surface patches grouped by collision mask, and collision spheres and boxes.
Everything else is counted in the coverage report, by class, so it is clear what a level file
leaves out.

One unreadable object never costs the level: it is left out and counted under `problems`.
"""
import math
import struct

from . import (LEVEL_MARKER_KEY, LEVEL_SCHEMA_VERSION, __version__, bigfile, classes, formats, levelfile, surfaces,
               textures, triggers)
from .zouna_hash import hex8

NO_OBJECT = "(no object)"
NOT_IN_PACK = "(object not in this pack)"
# What reading one object can raise: a body the decoder cannot follow, or a damaged compressed stream.
OBJECT_ERRORS = (formats.FormatError, bigfile.PackError, struct.error, textures.TextureError)
IDENTITY_UV = (1.0, 0.0, 0.0, 1.0, 0.0, 0.0)
# u8 normal component -> float, as the game decodes it
NORMAL_VALUES = [struct.pack("<f", c / 255.0 * 2.0 - 1.0) for c in range(256)]
IDENTITY = [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0]


def _columns(data, stride, start, size):
    return b"".join(data[i + start:i + start + size] for i in range(0, len(data), stride))


def _add_colours(vertex_buffer, colours):
    """Add vertex colours (bytes R, G, B per vertex), unless all are white, which changes nothing."""
    if colours.strip(b"\xff"):
        vertex_buffer["colours"] = levelfile.packed_array("u8", colours)


def _vertex_buffer(vb, invisible):
    if "positions" in vb:   # PSP build: parse_mesh_psp already decoded the vertices
        out = {"count": vb["count"], "stride": 0, "positions": levelfile.packed_array("f32", vb["positions"])}
        if "normals" in vb:
            out["normals"] = levelfile.packed_array("f32", vb["normals"])
        if "uvs" in vb and not invisible:
            out["uvs"] = levelfile.packed_array("f32", vb["uvs"])  # as on PC: v runs down the image
        if vb.get("skinned") and not invisible:
            out["skinned"] = True
        _add_colours(out, vb.get("colours", b""))
        return out
    data, stride = vb["data"], vb["stride"]  # parse_mesh guarantees stride >= 12
    out = {"count": vb["count"], "stride": stride,
           "positions": levelfile.packed_array("f32", _columns(data, stride, 0, 12))}
    if stride in (36, 48, 60) and not invisible:
        # Stored in D3D colour byte order: z at byte 16, y at 17, x at 18.
        values = NORMAL_VALUES
        normals = b"".join(values[data[i + 18]] + values[data[i + 17]] + values[data[i + 16]]
                           for i in range(0, len(data), stride))
        out["normals"] = levelfile.packed_array("f32", normals)
    elif stride == 24:
        out["normals"] = levelfile.packed_array("f32", _columns(data, stride, 12, 12))
    if stride in (36, 48, 60) and not invisible:
        # Diffuse texture coordinates at byte 20 (f32 u, v; v runs down the image, as in D3D).
        out["uvs"] = levelfile.packed_array("f32", _columns(data, stride, 20, 8))
    if stride in (48, 60) and not invisible:
        out["skinned"] = True  # positions are the stored ones; no skeleton is applied
    return out


def _mat_mul(a, b):
    """Product of two 4x4 matrices stored as 16 floats, row-major (row-vector convention)."""
    return [sum(a[i * 4 + k] * b[k * 4 + j] for k in range(4)) for i in range(4) for j in range(4)]


def _transform(point, world):
    x, y, z = point
    return [x * world[k] + y * world[4 + k] + z * world[8 + k] + world[12 + k] for k in range(3)]


def _largest_scale(world):
    return max(math.sqrt(sum(world[4 * row + k] ** 2 for k in range(3))) for row in range(3))


def _checked_groups(parsed, slots):
    """The groups whose index range and indices fit their buffers, and the number that do not. `slots` gives the slot
    in the mesh's own material list that each group draws (-1 for none), which becomes its `material` here."""
    vbs, ibs = parsed["vertex_buffers"], parsed["index_buffers"]
    groups, bad = [], 0
    for position, group in enumerate(parsed["groups"]):
        count = 3 * group["face_count"]
        ok = group["vb"] < len(vbs) and group["ib"] < len(ibs)
        if ok:
            ok = group["first_index"] + count <= ibs[group["ib"]]["count"]
        if ok and count:
            indices = struct.unpack_from("<%dH" % count, ibs[group["ib"]]["data"], 2 * group["first_index"])
            ok = max(indices) < vbs[group["vb"]]["count"]
        if not ok:
            bad += 1
            continue
        slot = slots[position]
        groups.append({"vb": group["vb"], "ib": group["ib"], "first_index": group["first_index"],
                       "index_count": count, "material": slot if 0 <= slot < len(parsed["material_names"]) else -1})
    return groups, bad


class LevelBuilder:
    def __init__(self, pack, name, pack_sha256, story=None, entry_name=None):
        self.pack = pack
        self.game = pack.game
        self.entry_name = entry_name or name  # the level's name in the output (extract.level_name)
        self.story = story  # story.Story, or None when the game's story scripts were not available
        self.triggers = []
        self.name = name
        self.pack_sha256 = pack_sha256
        self.materials = []
        self.material_index = {}
        self.bitmaps = []
        self.bitmap_index = {}    # Bitmap_Z name hash -> index in self.bitmaps, or None if unreadable
        self.texture_counts = {"bitmaps_not_in_pack": 0, "bitmap_errors": 0, "patches_without_uvs": 0}
        self.meshes = []
        self.mesh_index = {}      # object name hash -> index in self.meshes, or None if unreadable
        self.triangle_cache = {}  # mesh name hash -> triangle count, or -1
        self.skin_groups = None   # mesh name hash -> material names of its groups, once read
        self.splines = []
        self.markers = []
        self.surface_triangles = 0
        self.collision_shapes = []
        self.mesh_shapes = {}      # mesh index -> collision spheres and boxes in the mesh's space
        self.mask_cache = {}       # material name hash -> collision mask, or None
        self.anim_mask_cache = {}  # MaterialAnim_Z name hash -> name hash of its Material_Z, or None
        self.collision = {"mesh_triangles": 0, "meshes": 0, "nodes": 0, "surface_patches": 0,
                          "surface_patches_without_material": 0, "skinned_meshes_skipped": 0}
        self.problems = {"mesh_errors": 0, "bad_groups": 0, "node_errors": 0, "material_errors": 0,
                         "unresolved_parents": 0, "link_slot_mismatches": 0, "non_finite_values": 0,
                         "materials_not_in_pack": 0, "repeated_object_names": 0,
                         "volume_errors": 0, "property_errors": 0, "lod_errors": 0, "skin_errors": 0,
                         "surface_errors": 0, "surface_patches_skipped": 0, "spline_errors": 0,
                         "lods_without_mesh": 0, "collision_errors": 0, "sky_errors": 0}
        self.triangles = 0
        self.triangles_invisible = 0
        self.vertices = 0

    def number(self, value):
        short = levelfile.short_float(value)
        if short is None:
            self.problems["non_finite_values"] += 1
            return 0.0
        return short

    def material(self, name_hash):
        if name_hash not in self.material_index:
            entry = {"id": hex8(name_hash)}
            obj = self.pack.by_name.get(name_hash)
            if obj is None or obj.class_hash != classes.MATERIAL:
                self.problems["materials_not_in_pack"] += 1
            else:
                try:
                    parsed = self.game.parse_material(obj.body)
                except OBJECT_ERRORS:
                    self.problems["material_errors"] += 1
                else:
                    entry["diffuse"] = [self.number(v) for v in parsed["diffuse"]]
                    if any(parsed["emission"]):
                        entry["emission"] = [self.number(v) for v in parsed["emission"]]
                    entry["bitmap"] = hex8(parsed["bitmaps"][0]) if parsed["bitmaps"][0] else None
                    entry["flags"] = parsed["render_flags"]
                    texture = self.bitmap(parsed["bitmaps"][0]) if parsed["bitmaps"][0] else None
                    if self.game.is_hidden(parsed["render_flags"]):
                        texture = self.clear_texture()
                    if texture is not None:
                        entry["texture"] = texture
                    if tuple(parsed["uv_transform"]) != IDENTITY_UV:
                        entry["uv_transform"] = [self.number(v) for v in parsed["uv_transform"]]
            self.material_index[name_hash] = len(self.materials)
            self.materials.append(entry)
        return self.material_index[name_hash]

    def bitmap(self, name_hash):
        """Index of a texture in self.bitmaps, or None when the pack does not hold it or it cannot be read."""
        if name_hash not in self.bitmap_index:
            index = None
            obj = self.pack.by_name.get(name_hash)
            if obj is None or obj.class_hash != classes.BITMAP:
                self.texture_counts["bitmaps_not_in_pack"] += 1
            else:
                try:
                    width, height, kind, transparency, levels, data = self.game.decode_bitmap(obj.link, obj.body)
                except OBJECT_ERRORS:
                    self.texture_counts["bitmap_errors"] += 1
                else:
                    self.bitmaps.append({"id": hex8(name_hash), "width": width, "height": height, "format": kind,
                                         "transparency": transparency, "levels": [list(level) for level in levels],
                                         "data": levelfile.packed_array("u8", data)})
                    index = len(self.bitmaps) - 1
            self.bitmap_index[name_hash] = index
        return self.bitmap_index[name_hash]

    def clear_texture(self):
        """Index of a transparent pixel in self.bitmaps, for materials the game does not draw."""
        if None not in self.bitmap_index:
            self.bitmaps.append({"id": hex8(0), "width": 1, "height": 1, "format": "rgba8", "transparency": "cutout",
                                 "levels": [[1, 1, 0, 4]], "data": levelfile.packed_array("u8", bytes(4))})
            self.bitmap_index[None] = len(self.bitmaps) - 1
        return self.bitmap_index[None]

    def collision_mask(self, name_hash):
        """The collision mask of a material (u32 at body 0x84), or None when the pack does not hold it."""
        if name_hash not in self.mask_cache:
            obj = self.pack.by_name.get(name_hash)
            mask = None
            if obj is not None and obj.class_hash == classes.MATERIAL:
                try:
                    mask = self.game.parse_material(obj.body)["collision_mask"]
                except OBJECT_ERRORS:
                    pass
            self.mask_cache[name_hash] = mask
        return self.mask_cache[name_hash]

    def anim_material_name(self, name_hash):
        """The material a MaterialAnim_Z names (its first Material_Z link), or None."""
        if name_hash not in self.anim_mask_cache:
            found = None
            obj = self.pack.by_name.get(name_hash)
            if obj is not None and obj.class_hash == classes.MATERIAL_ANIM:
                try:
                    links = self.game.material_anim_links(obj)
                except OBJECT_ERRORS:
                    links = []
                for link in links:
                    target = self.pack.by_name.get(link)
                    if target is not None and target.class_hash == classes.MATERIAL:
                        found = link
                        break
            self.anim_mask_cache[name_hash] = found
        return self.anim_mask_cache[name_hash]

    def anim_collision_mask(self, name_hash):
        """The mask of the material a MaterialAnim_Z names, or None."""
        material = self.anim_material_name(name_hash)
        return None if material is None else self.collision_mask(material)

    def _mesh_collision(self, link, parsed):
        """Collision triangles of a mesh, grouped by mask (or None), and its spheres and boxes.
        Skinned meshes are skipped, as the game's mesh tests skip them."""
        found = parsed["collision"]
        if not (found["triangles"] or found["spheres"] or found["boxes"]):
            return None, []
        if link.get("object_flags", 0) & formats.FLAG_SKINNED_LAYOUT:
            self.collision["skinned_meshes_skipped"] += 1
            return None, []
        names = parsed["material_names"]
        vectors = found["vectors"]
        triangles = []
        for a, b, c, slot in found["triangles"]:
            if max(a, b, c) >= len(vectors):
                raise formats.FormatError("collision triangle refers to vertex %d of %d" % (max(a, b, c), len(vectors)))
            mask = self.collision_mask(names[slot]) if slot < len(names) else None
            triangles.append((-1 if mask is None else mask, a, b, c))
        triangles.sort(key=lambda triangle: triangle[0])  # stable: the pack order within one mask
        shapes = [{"kind": "sphere", "sphere": item["sphere"], "mask": item["mask"]} for item in found["spheres"]]
        shapes += [{"kind": "box", "box": formats.box_matrix(item["box"]), "mask": item["mask"]}
                   for item in found["boxes"]]
        if not triangles:
            return None, shapes
        groups = []
        for number, (mask, _a, _b, _c) in enumerate(triangles):
            if groups and groups[-1]["mask"] == mask:
                groups[-1]["index_count"] += 3
            else:
                groups.append({"first_index": 3 * number, "index_count": 3, "mask": mask})
        for group in groups:
            if group["mask"] == -1:
                group["mask"] = None
        positions = struct.pack("<%df" % (3 * len(vectors)),
                                *(value * formats.COLLISION_SCALE for vector in vectors for value in vector))
        indices = struct.pack("<%dH" % (3 * len(triangles)), *(i for _mask, a, b, c in triangles for i in (a, b, c)))
        return ({"positions": levelfile.packed_array("f32", positions),
                 "indices": levelfile.packed_array("u16", indices), "groups": groups}, shapes)

    def mesh(self, obj):
        """Index of the object's entry in self.meshes, or None when the mesh cannot be read."""
        if obj.name_hash not in self.mesh_index:
            try:
                link = self.game.parse_link(obj.link)
                parsed = self.game.parse_mesh(link, obj.body)
                invisible = bool(link.get("object_flags", 0) & formats.FLAG_INVISIBLE)
                vertex_buffers = [_vertex_buffer(vb, invisible) for vb in parsed["vertex_buffers"]]
                groups, bad_groups = _checked_groups(parsed, self._material_slots(obj, parsed))
            except OBJECT_ERRORS:
                self.problems["mesh_errors"] += 1
                self.mesh_index[obj.name_hash] = None
            else:
                try:
                    collision, shapes = self._mesh_collision(link, parsed)
                except OBJECT_ERRORS:
                    self.problems["collision_errors"] += 1
                    collision, shapes = None, []
                # Shared state is touched only from here on, and nothing below can fail:
                # a mesh is added completely or not at all.
                index = self._add_mesh(obj, link, parsed, invisible, vertex_buffers, groups, bad_groups)
                if collision is not None:
                    self.meshes[index]["collision"] = collision
                    self.collision["meshes"] += 1
                    self.collision["mesh_triangles"] += collision["indices"]["count"] // 3
                if shapes:
                    self.mesh_shapes[index] = shapes
                self.mesh_index[obj.name_hash] = index
        return self.mesh_index[obj.name_hash]

    def _skin_groups(self):
        """For each mesh that a skin of the pack deforms, the material names of its groups (Game.parse_skin)."""
        if self.skin_groups is None:
            self.skin_groups = {}
            for skin in self.pack.of_class(classes.SKIN):
                try:
                    meshes, groups = self.game.parse_skin(skin.body)
                except OBJECT_ERRORS:
                    continue  # counted under skin_errors when a node places the skin
                for mesh, names in zip(meshes, groups):
                    self.skin_groups.setdefault(mesh, names)
        return self.skin_groups

    def _material_slots(self, obj, parsed):
        """The material slot of each group of a mesh. The groups of skinned meshes store none (-1): their skin, or on
        PSP the group itself, gives the link name of the material instead. Without that name (inferred from the data):
        one material means every group uses it, and as many groups as materials means group i draws material i."""
        groups, materials = parsed["groups"], parsed["material_names"]
        slots = [group["material"] for group in groups]
        if not materials or any(slot != -1 for slot in slots):
            return slots
        names = [group.get("material_name") for group in groups]
        if None in names:
            names = self._skin_groups().get(obj.name_hash, ())
        if len(names) == len(groups):
            found = [self.pack.by_name.get(name) for name in materials]
            by_link_name = {}
            for slot, material in enumerate(found):
                if material is not None and material.class_hash == classes.MATERIAL:
                    by_link_name.setdefault(self.game.parse_link(material.link)["link_name"], slot)
            slots = [by_link_name.get(name, -1) for name in names]
        if len(materials) == 1 or len(materials) == len(groups):
            slots = [slot if slot != -1 else 0 if len(materials) == 1 else position
                     for position, slot in enumerate(slots)]
        return slots

    def _add_mesh(self, obj, link, parsed, invisible, vertex_buffers, groups, bad_groups):
        materials = [self.material(name) for name in parsed["material_names"]]
        for group in groups:
            if group["material"] >= 0:
                group["material"] = materials[group["material"]]
        triangles = sum(group["index_count"] for group in groups) // 3
        self.problems["bad_groups"] += bad_groups
        self.triangles += triangles
        self.triangles_invisible += triangles if invisible else 0
        self.vertices += sum(vb["count"] for vb in vertex_buffers)
        entry = {"id": hex8(obj.name_hash), "visible": not invisible,
                 "sphere": [self.number(v) for v in link.get("sphere", (0.0, 0.0, 0.0, 0.0))],
                 "vertex_buffers": vertex_buffers,
                 "index_buffers": [{"count": ib["count"], "indices": levelfile.packed_array("u16", ib["data"])}
                                   for ib in parsed["index_buffers"]],
                 "groups": groups}
        self.meshes.append(entry)
        return len(self.meshes) - 1

    def mesh_parts(self, target):
        """Mesh indices for an object a node places: a mesh, a LOD's most detailed mesh or skin, a
        skin's meshes (in their rest pose), or a surface's triangles. Empty when nothing can be drawn."""
        kind = target.class_hash
        if kind == classes.MESH:
            index = self.mesh(target)
            return [] if index is None else [index]
        if kind == classes.SURFACE:
            index = self.surface(target)
            return [] if index is None else [index]
        if kind == classes.SKIN:
            try:
                names = self.game.parse_skin(target.body)[0]
            except OBJECT_ERRORS:
                self.problems["skin_errors"] += 1
                return []
            found = [self.pack.by_name.get(name) for name in names]
            parts = [self.mesh(obj) for obj in found if obj is not None and obj.class_hash == classes.MESH]
            return [index for index in parts if index is not None]
        if kind == classes.LOD:
            try:
                names = self.game.parse_lod(target)["names"]
            except OBJECT_ERRORS:
                self.problems["lod_errors"] += 1
                return []
            candidates = [self.pack.by_name[name] for name in names if name in self.pack.by_name]
            meshes = [obj for obj in candidates if obj.class_hash == classes.MESH]
            if meshes:
                # The most detailed level: the mesh with the most triangles.
                return self.mesh_parts(max(meshes, key=self._triangle_count))
            skins = [obj for obj in candidates if obj.class_hash == classes.SKIN]
            if skins:
                return self.mesh_parts(skins[0])
            if names:
                self.problems["lods_without_mesh"] += 1
        return []

    def _empty_surface(self, obj):
        try:
            return not self.game.parse_surface(obj.body)["patches"]
        except OBJECT_ERRORS:
            return False

    def _empty_lod(self, obj):
        try:
            return not self.game.parse_lod(obj)["names"]
        except OBJECT_ERRORS:
            return False

    def _triangle_count(self, obj):
        """Triangles of a mesh, or -1 when it cannot be read (used to pick a LOD's most detailed mesh)."""
        if obj.name_hash not in self.triangle_cache:
            try:
                parsed = self.game.parse_mesh(self.game.parse_link(obj.link), obj.body)
                self.triangle_cache[obj.name_hash] = sum(group["face_count"] for group in parsed["groups"])
            except OBJECT_ERRORS:
                self.triangle_cache[obj.name_hash] = -1
        return self.triangle_cache[obj.name_hash]

    def surface(self, obj):
        """Index of a surface's triangles in self.meshes (a mesh entry of kind "surface"), or None."""
        if obj.name_hash in self.mesh_index:
            return self.mesh_index[obj.name_hash]
        index = None
        try:
            link = self.game.parse_link(obj.link)
            parsed = self.game.parse_surface(obj.body)
            # Patches are grouped by the collision mask of their material, so the collision layer can
            # show them by kind (-1 sorts the patches whose material is not in the pack first), then by
            # the material itself, which gives them their texture.
            names = [self.anim_material_name(patch["material_anim"]) for patch in parsed["patches"]]
            masks = [None if name is None else self.collision_mask(name) for name in names]
            keys = [(-1 if mask is None else mask, -1 if name is None else self.material(name))
                    for mask, name in zip(masks, names)]
            chunks, skipped = surfaces.tessellate_grouped(parsed, keys, counts=self.texture_counts,
                                                         tolerance=self.game.surface_tolerance)
        except OBJECT_ERRORS:
            self.problems["surface_errors"] += 1
        else:
            self.problems["surface_patches_skipped"] += skipped
            self.collision["surface_patches"] += len(masks)
            self.collision["surface_patches_without_material"] += masks.count(None)
            if chunks:
                vertex_buffers, index_buffers, groups = [], [], []
                for number, (positions, indices, runs, uvs, colours) in enumerate(chunks):
                    vertex_buffers.append({"count": len(positions) // 3, "stride": 12, "positions": levelfile.packed_array(
                        "f32", struct.pack("<%df" % len(positions), *positions)), "uvs": levelfile.packed_array(
                        "f32", struct.pack("<%df" % len(uvs), *uvs))})
                    _add_colours(vertex_buffers[-1], bytes(round(255 * min(1.0, max(0.0, c))) for c in colours))
                    index_buffers.append({"count": len(indices), "indices": levelfile.packed_array(
                        "u16", struct.pack("<%dH" % len(indices), *indices))})
                    for (mask, material), first, count in runs:
                        groups.append({"vb": number, "ib": number, "first_index": first, "index_count": count,
                                       "material": material, "mask": None if mask == -1 else mask})
                    self.surface_triangles += len(indices) // 3
                self.meshes.append({"id": hex8(obj.name_hash), "visible": True, "kind": "surface",
                                    "sphere": [self.number(v) for v in link.get("sphere", (0.0, 0.0, 0.0, 0.0))],
                                    "vertex_buffers": vertex_buffers, "index_buffers": index_buffers,
                                    "groups": groups})
                index = len(self.meshes) - 1
        self.mesh_index[obj.name_hash] = index
        return index

    def _node_collision(self, index, world, target, parts):
        """World-space collision spheres and boxes of the node's meshes and, for a LOD, its own; and the
        count of nodes that collide."""
        shapes = [(shape, "Mesh_Z") for part in parts for shape in self.mesh_shapes.get(part, ())]
        if target.class_hash == classes.LOD:
            try:
                lod = self.game.parse_lod(target)
            except OBJECT_ERRORS:
                lod = {"spheres": [], "boxes": []}  # already counted under lod_errors by mesh_parts
            shapes += [({"kind": "sphere", "sphere": item["sphere"], "mask": item["mask"]}, "Lod_Z")
                       for item in lod["spheres"]]
            shapes += [({"kind": "box", "box": formats.box_matrix(item["box"]), "mask": item["mask"]}, "Lod_Z")
                       for item in lod["boxes"]]
        if shapes or any("collision" in self.meshes[part] or self.meshes[part].get("kind") == "surface"
                         for part in parts):
            self.collision["nodes"] += 1
        scale = _largest_scale(world)
        for shape, origin in shapes:
            out = {"node": index, "from": origin, "kind": shape["kind"], "mask": shape["mask"]}
            if shape["kind"] == "box":
                out["box"] = [self.number(v) for v in _mat_mul(shape["box"], world)]
            else:
                centre = _transform(shape["sphere"][:3], world)
                out["sphere"] = [self.number(v) for v in centre + [shape["sphere"][3] * scale]]
            self.collision_shapes.append(out)

    def _other_object(self, index, entry, parsed, target):
        """Splines become lines; lights, fog and the like become point markers. True when drawn."""
        world = parsed["world"]
        if target.class_hash == classes.SPLINE:
            try:
                points = formats.parse_spline(target.body)["points"]
            except OBJECT_ERRORS:
                self.problems["spline_errors"] += 1
                return False
            if len(points) < 2:
                return False
            line = []
            for x, y, z in points:
                line.extend(self.number(x * world[k] + y * world[4 + k] + z * world[8 + k] + world[12 + k])
                            for k in range(3))
            self.splines.append({"node": index, "id": entry["id"], "points": line})
            return True
        name = classes.MARKER_CLASSES.get(target.class_hash)
        if name is None:
            return False
        self.markers.append({"node": index, "id": entry["id"], "kind": name[:-2],
                             "position": [self.number(v) for v in world[12:15]]})
        return True

    def build(self):
        pack = self.pack
        self.problems["repeated_object_names"] = len(pack.objects) - len(pack.by_name)
        node_objects = pack.of_class(classes.NODE)
        node_index = {obj.name_hash: i for i, obj in enumerate(node_objects)}
        sky = self._sky_nodes()
        nodes = []
        by_class = {}
        for obj in node_objects:
            entry = {"id": hex8(obj.name_hash), "parent": -1, "class": None, "object": None}
            try:
                parsed = self.game.parse_node(obj.body)
                links = self.game.parse_link(obj.link)["links"]
            except OBJECT_ERRORS:
                self.problems["node_errors"] += 1
                entry["world"] = list(IDENTITY)
                nodes.append(entry)
                self._count(by_class, NO_OBJECT, False)
                continue
            if parsed["parent"]:
                if parsed["parent"] in node_index:
                    entry["parent"] = node_index[parsed["parent"]]
                else:
                    self.problems["unresolved_parents"] += 1
            # The object a node places is name slot 4; the same name leads the node's link list.
            if self.game.links_name_object and (links[0] if links else 0) != parsed["object"]:
                self.problems["link_slot_mismatches"] += 1
            drawn = False
            label = NO_OBJECT
            target = None
            if parsed["object"]:
                entry["object"] = hex8(parsed["object"])
                target = pack.by_name.get(parsed["object"])
                if target is None:
                    label = NOT_IN_PACK
                else:
                    label = entry["class"] = classes.class_name(target.class_hash)
                    parts = self.mesh_parts(target)
                    if not parts and target.class_hash == classes.SURFACE and self._empty_surface(target):
                        label = entry["class"] = "Surface_Z (no patches)"  # nothing to draw
                    if not parts and target.class_hash == classes.LOD and self._empty_lod(target):
                        label = entry["class"] = "Lod_Z (no objects)"      # nothing to draw
                    if parts:
                        entry["mesh"] = parts[0]
                        if len(parts) > 1:
                            entry["parts"] = parts[1:]
                        drawn = True
                    elif self._other_object(len(nodes), entry, parsed, target):
                        drawn = True
                    self._node_collision(len(nodes), parsed["world"], target, parts)
            entry["world"] = [self.number(v) for v in parsed["world"]]
            if obj.name_hash in sky:
                entry["sky"] = True
            if self._trigger(len(nodes), entry, parsed, target if parsed["object"] else None):
                drawn = drawn or label == "CollisionVol_Z"
            nodes.append(entry)
            self._count(by_class, label, drawn)

        coverage = {
            "nodes": len(nodes),
            "nodes_drawn": sum(row["drawn"] for row in by_class.values()),  # a mesh or trigger boxes
            # Drawn nodes whose mesh the game never shows (shadow and volume meshes).
            "nodes_invisible": sum(1 for node in nodes if "mesh" in node
                                   and not self.meshes[node["mesh"]]["visible"]),
            "by_class": {label: by_class[label] for label in sorted(by_class)},
            "meshes_in_pack": len(pack.of_class(classes.MESH)),
            "meshes_written": len(self.meshes),
            "vertices": self.vertices,
            "triangles": self.triangles,
            "triangles_invisible": self.triangles_invisible,
            "surface_triangles": self.surface_triangles,
            "splines": len(self.splines),
            "markers": len(self.markers),
            "objects_in_pack": len(pack.objects),
            "triggers": len(self.triggers),
            "trigger_boxes": sum(len(trigger.get("boxes", ())) for trigger in self.triggers),
            "story_scripts": self.story is not None,
            "sky_nodes": sum(1 for node in nodes if node.get("sky")),
            "collision": dict(self.collision, shapes=len(self.collision_shapes)),
            "textures": dict({"bitmaps": len(self.bitmaps), "bytes": sum(b["data"]["count"] for b in self.bitmaps),
                              "materials_textured": sum(1 for m in self.materials if "texture" in m)},
                             **self.texture_counts),
            "problems": {key: value for key, value in self.problems.items() if value},
        }
        return {
            LEVEL_MARKER_KEY: LEVEL_SCHEMA_VERSION,
            "level": self.entry_name,
            "platform": pack.platform,
            "game": self.game.name,
            "titles": self.game.titles(self.name),
            "source": {"pack_sha256": self.pack_sha256, "pack_version": pack.version, "extractor": __version__},
            "coverage": coverage,
            "materials": self.materials,
            "bitmaps": self.bitmaps,
            "meshes": self.meshes,
            "nodes": nodes,
            "triggers": self.triggers,
            "splines": self.splines,
            "markers": self.markers,
            "collision_shapes": self.collision_shapes,
        }

    def _sky_nodes(self):
        """Name hashes of the nodes the level's Warp_Z (its sky) lists. The game draws them around the
        camera; at their stored place they sit over the level, so the viewer hides them by default.
        A level pack has one Warp_Z, and its list is empty or exactly one whole subtree."""
        found = set()
        for warp in self.pack.of_class(classes.WARP):
            try:
                found.update(self.game.sky_links(warp, self.pack))
            except OBJECT_ERRORS:
                self.problems["sky_errors"] += 1
        return found

    def _trigger(self, index, entry, parsed, target):
        """Add the node to self.triggers when it is a volume or tied to a mission or cutscene."""
        is_volume = target is not None and target.class_hash == classes.COLLISION_VOLUME
        properties, mission_hash = [], 0
        holder = self.pack.by_name.get(parsed["user_define"]) if parsed["user_define"] else None
        if holder is not None and holder.class_hash == classes.USER_DEFINE:
            try:
                properties = formats.parse_userdefine(holder.body)
                mission_hash = self.game.parse_link(holder.link)["link_name"]
            except OBJECT_ERRORS:
                self.problems["property_errors"] += 1
        # The link name is the mission's name hash for mission objects; for other property texts it
        # is something else, so only a name the story scripts know counts as a mission.
        mission = self.story.mission(mission_hash) if (self.story and mission_hash) else None
        group = triggers.category(is_volume, properties, mission)
        if group is None:
            return False
        boxes = None
        if is_volume:
            try:
                boxes = formats.parse_collision_volume(target.body)["boxes"]
            except OBJECT_ERRORS:
                self.problems["volume_errors"] += 1
                if group == triggers.PLAIN_VOLUME:
                    return False
        required = self.story.required(self.name, mission) if (self.story and mission) else None
        scene_list = []
        for key, scene in triggers.scenes(properties):
            kind = triggers.kind(key)
            # Rtc.tsc knows cutscenes only; a movie's skip flag is not in the scripts.
            noskip = self.story.noskip.get(scene.rstrip("_")) if (self.story and kind == "cutscene") else None
            if self.game.always_skippable:
                noskip = False
            scene_list.append({"key": key, "scene": scene, "kind": kind, "when": triggers.WHEN[key],
                               "noskip": noskip,
                               "avoid": triggers.avoidability(key, scene, properties, mission, required)})
        title = self.game.mission_title(self.name, mission)
        trigger = {"node": index, "id": entry["id"], "category": group,
                   "label": triggers.label(scene_list, "%s: %s" % (mission, title) if title else mission, group),
                   "mission": mission,
                   "required": required, "scenes": scene_list, "properties": properties}
        if title:
            trigger["mission_title"] = title
        effects = self.story.effects_of(self.name, mission) if (self.story and mission) else []
        if effects:
            trigger["effects"] = effects
        world = parsed["world"]
        if boxes:
            trigger["boxes"] = [[self.number(v) for v in _mat_mul(box, world)] for box in boxes]
        else:
            sphere = parsed["world_sphere"]
            if not sphere[3] >= 0.0:
                # The game stores an empty sphere (radius -1, centre at the origin) on these nodes, so the
                # marker is the node's own position instead.
                sphere = (world[12], world[13], world[14], 0.0)
            trigger["sphere"] = [self.number(v) for v in sphere]
        entry["trigger"] = len(self.triggers)
        self.triggers.append(trigger)
        return bool(boxes)

    @staticmethod
    def _count(by_class, label, drawn):
        row = by_class.setdefault(label, {"nodes": 0, "drawn": 0})
        row["nodes"] += 1
        row["drawn"] += int(drawn)


def build_level(pack, name, pack_sha256, story=None, entry_name=None):
    return LevelBuilder(pack, name, pack_sha256, story, entry_name).build()


def story_missions(pack, story):
    """Missions of this pack whose property text has NEXTCHAPTER: they advance the story."""
    found = set()
    for holder in pack.of_class(classes.USER_DEFINE):
        try:
            properties = formats.parse_userdefine(holder.body)
            mission = story.mission(pack.game.parse_link(holder.link)["link_name"])
        except OBJECT_ERRORS:
            continue
        if mission and "NEXTCHAPTER" in triggers.keys(properties):
            found.add(mission)
    return found
