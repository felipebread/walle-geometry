"""What the extractor needs to know about a game."""
import struct

from .. import classes, formats, surfaces, textures

SMALL_WORLD_TOLERANCE = 0.02  # for curved surfaces, in game units: rats and toys have smaller worlds than WALL-E
VERSION_TAIL = " - Asobo Studio - Internal Cross Technology"


class Game:
    """One game on one platform. The decoders here are WALL-E's (`formats` and `textures`), the game the extractor was
    first written for; a game replaces those that differ for it. Each returns what WALL-E's returns, so the level
    builder does not need to know the game."""

    name = None        # as shown in the viewer
    suffix = ""        # added to the pack name of its levels, before .PSP: games share pack names such as MENU
    versions = {}      # platform ("pc" or "psp") -> version text of its packs
    TITLES = ()        # (pack name, titles of the levels in it), in the order they are played
    MISSION_TITLES = {}     # (pack name, mission name) -> title
    story_folder = ("GameTsc", "Story")  # where the story scripts are, in the folder that holds WORLD
    story_scripts = ("Levels", "Events", "Chapters", "Rtc")  # the ones that are read; all must be there
    missions_by_chapter = False  # True when the scripts tell missions apart by chapter, not by level
    links_name_object = False  # True when a node's link header lists the object it places first
    always_skippable = False  # True when every cutscene and movie can be skipped; else the scripts say it (NOSKIP)
    surface_tolerance = surfaces.TOLERANCE

    parse_link = staticmethod(formats.parse_link)
    parse_node = staticmethod(formats.parse_node)
    parse_material = staticmethod(formats.parse_material)
    parse_surface = staticmethod(formats.parse_surface)

    def __init__(self, platform):
        self.platform = platform

    # ------------------------------------------------------------------------- titles
    @classmethod
    def titles(cls, pack):
        """In-game titles of the levels in a pack; empty for menus, tests and the like."""
        return list(dict(cls.TITLES).get(pack.upper(), ()))

    @classmethod
    def order(cls, pack):
        """Position in TITLES; packs without a title come after all others."""
        return next((at for at, (name, _titles) in enumerate(cls.TITLES) if name == pack.upper()), len(cls.TITLES))

    @classmethod
    def mission_title(cls, pack, mission):
        return cls.MISSION_TITLES.get((pack.upper(), mission))

    # ------------------------------------------------------------------------- objects
    def parse_mesh(self, link, body):
        return (formats.parse_mesh_psp if self.platform == "psp" else formats.parse_mesh)(link, body)

    def parse_skin(self, body):
        """(names of the meshes a Skin_Z deforms, for each mesh the material names of its groups). The second list is
        empty on PSP, where the meshes hold those names themselves, and may be on PC."""
        return formats.parse_skin(body, materials=self.platform == "pc")

    def decode_bitmap(self, link, body):
        return (textures.decode_psp if self.platform == "psp" else textures.decode)(link, body)

    def parse_lod(self, obj):
        return formats.parse_lod(obj.body)

    def is_hidden(self, render_flags):
        """True for a material the game does not draw."""
        return False

    def material_anim_links(self, obj):
        """Names a MaterialAnim_Z refers to; the first one that is a Material_Z is the material it animates."""
        return self.parse_link(obj.link)["links"]

    def sky_links(self, warp, pack):
        """Names a Warp_Z refers to, with all nodes of the level's sky among them."""
        return self.parse_link(warp.link)["links"]


class OffsetGame(Game):
    """A game whose nodes and materials differ from WALL-E's only in where their fields are."""

    node_user_define = None  # name slot in a Node_Z
    node_sphere = None       # offset of the world bounding sphere in a Node_Z
    node_tail = 0            # bytes after the world matrix of a Node_Z
    material_masks = None    # offsets of the collision mask and the render flags in a Material_Z
    material_bitmaps = None  # offset of the texture names in a Material_Z; the first one is the diffuse texture

    def is_hidden(self, render_flags):
        # Ratatouille skips these when it draws a mesh. In the other games it is inferred: most of them are solid,
        # half transparent and plain red or grey, as an invisible wall would look in an editor.
        return bool(render_flags & 0x80)

    def parse_node(self, body):
        world = len(body) - self.node_tail - 64
        if world < self.node_sphere + 16:
            raise formats.FormatError("node body is too short (%d bytes)" % len(body))
        names = struct.unpack_from("<8I", body, 0)
        return {"parent": names[formats.NODE_PARENT], "object": names[formats.NODE_OBJECT],
                "user_define": names[self.node_user_define], "names": names,
                "world_sphere": struct.unpack_from("<4f", body, self.node_sphere),
                "world": struct.unpack_from("<16f", body, world)}

    def parse_material(self, body):
        if len(body) < self.material_bitmaps + 4:
            raise formats.FormatError("material body is too short")
        mask, flags = self.material_masks
        uv_rows = formats.MATERIAL_UV_ROWS + (formats.MATERIAL_UV_OFFSET,)
        return {"diffuse": struct.unpack_from("<4f", body, 0),
                "emission": struct.unpack_from("<3f", body, formats.MATERIAL_EMISSION),
                "collision_mask": struct.unpack_from("<I", body, mask)[0],
                "render_flags": struct.unpack_from("<I", body, flags)[0],
                "uv_transform": tuple(value for at in uv_rows for value in struct.unpack_from("<2f", body, at)),
                "bitmaps": struct.unpack_from("<I", body, self.material_bitmaps)}

    def sky_links(self, warp, pack):
        """The Warp_Z names the sky's root node only (after u32 flags, 9 x Vec3f and 6 material names)."""
        children = {}
        for node in pack.of_class(classes.NODE):
            children.setdefault(self.parse_node(node.body)["parent"], []).append(node.name_hash)
        found, waiting = set(), [name for name in struct.unpack_from("<I", warp.body, 136) if name]
        while waiting:
            name = waiting.pop()
            if name not in found:
                found.add(name)
                waiting.extend(children.get(name, ()))
        return found


def bitmap_transparency(value):
    """A bitmap's transparency in words."""
    if value not in formats.BITMAP_TRANSPARENCY:
        raise formats.FormatError("bitmap transparency %d is not known" % value)
    return formats.BITMAP_TRANSPARENCY[value]
