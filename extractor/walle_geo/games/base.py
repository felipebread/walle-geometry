"""What the extractor needs to know about a game."""
from .. import formats, textures

VERSION_TAIL = " - Asobo Studio - Internal Cross Technology"


class Game:
    """One game on one platform. The decoders here are WALL-E's (`formats` and `textures`), the game the extractor was
    first written for; a game replaces those that differ for it. Each returns what WALL-E's returns, so the level
    builder does not need to know the game."""

    name = None        # as shown in the viewer
    suffix = ""        # added to the pack name of its levels, before .PSP: games share pack names such as MENU
    versions = {}      # platform ("pc" or "psp") -> version text of its packs
    TITLES = ()        # (pack name, titles of the levels in it), in the order they are played
    story_folder = ("GameTsc", "Story")  # where the story scripts are, in the folder that holds WORLD
    story_scripts = ("Levels", "Events", "Chapters", "Rtc")  # the ones that are read; all must be there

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

    def material_anim_links(self, obj):
        """Names a MaterialAnim_Z refers to; the first one that is a Material_Z is the material it animates."""
        return self.parse_link(obj.link)["links"]

    def sky_links(self, warp, pack):
        """Names a Warp_Z refers to, with all nodes of the level's sky among them."""
        return self.parse_link(warp.link)["links"]
