"""Ratatouille (2007), PC.

A node has 8 name slots instead of WALL-E's 9 and a material 4 textures instead of 8; the vertex and index counts of
a mesh are u16, and its groups name neither buffers nor materials. The layouts are bff's (github.com/widberg/bff);
they account for every byte of every mesh and skin of the release they were tried with.
"""
import struct

from .. import formats, textures
from ..formats import FormatError, Reader
from .base import SMALL_WORLD_TOLERANCE, VERSION_TAIL, OffsetGame, bitmap_transparency


class Ratatouille(OffsetGame):
    name = "Ratatouille"
    suffix = ".RAT"
    versions = {"pc": "v1.06.63.02" + VERSION_TAIL}
    story_folder = ()  # it has no GameTsc folder: the scripts are in the game folder, beside WORLD
    story_scripts = ("Levels", "Events")
    always_skippable = True
    surface_tolerance = SMALL_WORLD_TOLERANCE
    node_user_define = 5
    node_sphere = 0x110
    node_tail = 18
    material_masks = (0x84, 0x88)
    material_bitmaps = 0x91
    LOD_HAS_SOUNDS = 0x100000  # object flag

    @staticmethod
    def _skip_points(reader):
        """The points and their morph targets, at the start of a mesh or surface (after the Vec3f points)."""
        reader.skip_array(16)
        reader.skip_array(16)
        for _ in range(reader.u32()):
            reader.u32()
            reader.skip_array(16)

    def parse_mesh(self, link, body):
        reader = Reader(body)
        reader.skip_array(12)
        self._skip_points(reader)
        reader.skip_array(8)
        reader.skip_array(12)
        mesh = formats._mesh_materials_and_collision(reader, link)
        reader.skip_array(4)
        vertex_buffers, index_buffers, groups = [], [], []
        for _ in range(reader.u32()):
            count, stride = struct.unpack("<2H", reader.take(4))
            if stride < 12:
                raise FormatError("vertex stride %d is too small to hold a position" % stride)
            vertex_buffers.append({"count": count, "stride": stride, "data": reader.take(count * stride)})
        for _ in range(reader.u32()):
            count, = struct.unpack("<H", reader.take(2))
            index_buffers.append({"count": count, "data": reader.take(count * 2)})
        total = reader.u32()
        # Inferred from the data: there is one buffer pair per group or one for all of them.
        for number in range(total):
            vertex_count, first_index, face_count = struct.unpack_from("<2HI", reader.take(36), 20)
            groups.append({"vb": number if len(vertex_buffers) == total else 0,
                           "ib": number if len(index_buffers) == total else 0, "flags": 0,
                           "vertex_count": vertex_count, "first_index": first_index, "face_count": face_count,
                           "material": -1})
        return dict(mesh, vertex_buffers=vertex_buffers, index_buffers=index_buffers, groups=groups)

    def parse_surface(self, body):
        reader = Reader(body)
        points = reader.vectors()
        self._skip_points(reader)
        reader.skip_array(32)
        reader.skip_array(32)
        return formats._surface_patches(reader, points)

    def parse_lod(self, obj):
        reader = Reader(obj.body)
        if reader.u32():
            reader.take(28)
        spheres, boxes = formats._spheres(reader), formats._boxes(reader)
        reader.skip_array(44)  # collision cylinders
        reader.take(12)        # fade distances
        names = reader.names()
        reader.u32()
        reader.skip_array(8)
        if self.parse_link(obj.link).get("object_flags", 0) & self.LOD_HAS_SOUNDS:
            reader.skip_array(8)
        return {"names": names, "user_define": reader.u32(), "spheres": spheres, "boxes": boxes}

    def decode_bitmap(self, link, body):
        """The body is u32 width, height and size, u8 format, format again, palette format, transparency and mip count,
        3 more bytes, then the data as in WALL-E's: a DDS file, or raw A8L8 pixels. A few are raw B, G, R(, A) bytes."""
        if len(body) < 20:
            raise FormatError("bitmap is too short")
        width, height, _size, _copy, fmt, _palette, transparency = struct.unpack_from("<3I4B", body, 0)
        if fmt != textures.FORMAT_A8L8 and body[20:24] != textures.DDS_MAGIC:
            raw, size = body[20:], (len(body) - 20) // max(1, width * height)
            if size not in (3, 4) or len(raw) != width * height * size:
                raise textures.TextureError("bitmap data is neither a DDS file nor raw colours")
            rgba = bytearray(b"\xff" * (width * height * 4))
            for channel, at in enumerate((2, 1, 0, 3)[:size]):
                rgba[at::4] = raw[channel::size]
            return width, height, "rgba8", bitmap_transparency(transparency), [(width, height, 0, len(rgba))], bytes(rgba)
        return textures.decode_bitmap({"width": width, "height": height, "format": fmt, "data": body[20:],
                                       "transparency": bitmap_transparency(transparency)})

    # As in the game's text file. MG_ALARM has the title of its loading screen (the level list gives it the kitchen
    # pipe's). Order: the worlds as they are played, each with its mini-games, then the multiplayer games.
    TITLES = (
        ("MB", ("Somewhere in France",)),
        ("MB_RIVER", ("Destiny River",)),
        ("SW", ("Home Stink Home",)),
        ("RAFT_SW", ("Oh Smelly Water",)),
        ("WI_FISH", ("Fishing for treasures",)),
        ("CT_MUR", ("Paris Streets",)),
        ("CT", ("The City of Lights",)),
        ("CT_CHA", ("How'd You Make That?",)),
        ("PIPE_CT", ("Leaky Pipes",)),
        ("WI_FISH2", ("Food Fishing",)),
        ("DREAM01", ("That's a Loot of Fruit",)),
        ("DREAM02", ("This is a Steakout!",)),
        ("DREAM03", ("Say Cheese!",)),
        ("MG_ALARM", ("Sound the Alarm!",)),
        ("KD", ("Little Chef - Big Kitchen",)),
        ("PIPE_SW", ("Underground Fun",)),
        ("KD_CHA", ("Chop Chop Chase",)),
        ("MG_CAKE", ("Cake & Bake",)),
        ("MG_SOUP", ("Soup, Line, and Sinker",)),
        ("MG_POTA", ("Peeling Potatoes",)),
        ("MG_PLAT1", ("Salad Ballad",)),
        ("HS_SARBA", ("Take Aim and Blow",)),
        ("WI_CREPE", ("Wait for the Crepe",)),
        ("DREAM04", ("Dirty Dish Fright",)),
        ("MK", ("The City Market",)),
        ("MK_CHA", ("Harried Grocery Havoc",)),
        ("PIPE_MK", ("The Slide of Your Life",)),
        ("DREAM05", ("Pasta Persuasion",)),
        ("DREAM06", ("Desserted Wonderland",)),
        ("DREAM07", ("Veggie Vault",)),
        ("WI_WASH2", ("Spick & Span Pumpkins",)),
        ("MG_FEN", ("Shocking Starter",)),
        ("KN", ("The Desserted Kitchen",)),
        ("KN_CHA", ("Was the Food That Bad?",)),
        ("WI_WASH", ("Lean, Mean, Dishwashing Machine",)),
        ("PIPE_KN", ("Kitchen Pipe",)),
        ("DREAM10", ("Kitchen Chaos",)),
        ("DREAM11", ("Sausage Shenanigan",)),
        ("DREAM08", ("Soaring Strawberries",)),
        ("MG_CAKE2", ("This Ain't no Cakewalk",)),
        ("MG_SOUP2", ("Ratatouille",)),
        ("MG_PLAT2", ("Stacking for a Salad",)),
        ("MG_MIXER", ("Appetite for Appetizers",)),
        ("MG_SOUP3", ("Soupy Assistance",)),
        ("MULTI01", ("Rat Race",)),
        ("MULTIKN", ("Closet Collection",)),
        ("MULTIBAL", ("Last Rat Standing",)),
        ("MULTIROP", ("Tightrope Chaos",)),
    )
    MISSION_TITLES = {
        ("MB", "MISSION_TUTORIAL1"): "How to Walk",
        ("MB", "MISSION_TUTORIAL2"): "How to Jump",
        ("MB", "MISSION_TUTORIAL3"): "How to Climb Walls",
        ("MB", "MISSION_TUTORIAL4"): "How to Carry Objects",
        ("MB", "MISSION_TUTORIAL5"): "How to Swing on Poles",
        ("MB", "MISSION_TUTORIAL6"): "Finding Apples in the Dark",
        ("MB", "MISSION_TUTORIAL7"): "How to Rat on Ball",
        ("MB", "MISSION_TUTORIAL8"): "How to Tightrope",
        ("MB", "MISSION_TUTORIAL9"): "How to Beam Run",
        ("MB", "MISSION_TUTORIAL10"): "How to Point Jump",
        ("MB", "MISSION_TUTORIAL11"): "Hidden and Dangerous",
        ("MB", "MISSION_TUTORIAL12"): "How to Spoon Swing",
        ("MB", "MISSION_TUTORIAL13"): "How to Raft",
        ("SW", "MISSION_RAFT1"): "Oh Smelly Water",
        ("SW", "MISSION_WII_FISH1"): "Fishing for treasures",
        ("CT", "MISSION_WII_FISH2"): "Food Fishing",
        ("KN", "MISSION_WII_WASH1"): "Lean, Mean, Dishwashing Machine",
        ("MK", "MISSION_WII_WASH2"): "Spick & Span Pumpkins",
        ("KD", "MISSION_WII_CREPE1"): "Wait for the Crepe",
        ("CT", "MISSION_SWITCH2"): "How Now Bowwow",
        ("CT", "MISSION_CONTAINER1"): "Doggy Distraction",
        ("CT", "MISSION_SWITCH1"): "Magpie Madness",
        ("CT", "MISSION_HEIST1"): "The Bucket o' Slop",
        ("CT", "MISSION_GLISSADE1"): "Leaky Pipes",
        ("CT", "MISSION_DREAM1"): "That's a Loot of Fruit",
        ("CT", "MISSION_DREAM2"): "This is a Steakout!",
        ("CT", "MISSION_DREAM3"): "Say Cheese!",
        ("CT", "MISSION_CHASE1"): "How'd You Make That?",
        ("KD", "MISSION_SWITCH1"): "Gaseous Distractions",
        ("KD", "MISSION_SWITCH2"): "Heave-n-Ho",
        ("KD", "MISSION_SWITCH3"): "The Key to my Success",
        ("KD", "MISSION_HEIST1"): "Walk out the Walk-in",
        ("KD", "MISSION_DREAM4"): "Dirty Dish Fright",
        ("KD", "MISSION_CHASE1"): "Chop Chop Chase",
        ("KD", "MISSION_LINGUINIMAKING1"): "Cake Conundrum",
        ("KD", "MISSION_LINGUINIMAKING2"): "What Food Group is Soup?",
        ("KD", "MISSION_LINGUINIMAKING3"): "Salad Ballad",
        ("KD", "MISSION_GLISSADE1"): "Underground Fun",
        ("MK", "MISSION_CONTAINER3"): "Fuse Quest",
        ("MK", "MISSION_CONTAINER1"): "French Food",
        ("MK", "MISSION_CONTAINER2"): "Basket Breakout",
        ("MK", "MISSION_HEIST1"): "Delivery Diversion",
        ("MK", "MISSION_GLISSADE1"): "The Slide of Your Life",
        ("MK", "MISSION_DREAM5"): "Pasta Persuasion",
        ("MK", "MISSION_DREAM6"): "Desserted Wonderland",
        ("MK", "MISSION_DREAM7"): "Veggie Vault",
        ("MK", "MISSION_CHASE1"): "Harried Grocery Havoc",
        ("KN", "MISSION_CONTAINER1"): "Skinner to Storage",
        ("KN", "MISSION_CONTAINER2"): "Rat Trap Whack!",
        ("KN", "MISSION_SWITCH9"): "Who Took the Book?",
        ("KN", "MISSION_HEIST1"): "Satisfy Your Ego",
        ("KN", "MISSION_GLISSADE1"): "Kitchen Pipe",
        ("KN", "MISSION_DREAM8"): "Soaring Strawberries",
        ("KN", "MISSION_DREAM10"): "Kitchen Chaos",
        ("KN", "MISSION_DREAM11"): "Sausage Shenanigan",
        ("KN", "MISSION_CHASE1"): "Was the Food That Bad?",
    }
