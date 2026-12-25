"""Toy Story 3 (2010), PSP: as Up, with one more name slot in a node and longer materials."""
from .. import formats
from .base import SMALL_WORLD_TOLERANCE, VERSION_TAIL
from .up import Up


class ToyStory3(Up):
    name = "Toy Story 3"
    suffix = ".TS3"
    versions = {"psp": "v1.634.78.15" + VERSION_TAIL}
    surface_tolerance = SMALL_WORLD_TOLERANCE
    node_sphere = 0x7C
    material_bitmaps = 144

    def _mesh_link_start(self, reader):
        reader.names()
        reader.take(12)

    def _mesh_start(self, reader):
        super()._mesh_start(reader)
        reader.skip_array(4)

    def _mesh_buffers(self, reader, link, mesh):
        reader.take(4 * 8)  # empty arrays
        mesh["collision"]["vectors"] = formats._records(reader, formats.SHORT_VECTOR)
        return formats._psp_groups(reader, link, mesh)

    # As in the game's text file. A level can have several packs. Order: the story, Woody's Roundup, the Buzz
    # Lightyear game and the aliens. Some of the last three kinds are downloadable and not on the disc.
    TITLES = (
        ("TRAIN1", ("WESTERN PLAYTIME",)),
        ("ROOM1", ("OPERATION PHONE CALL",)),
        ("ROOM2", ("OPERATION PHONE CALL",)),
        ("ROOM3", ("OPERATION PHONE CALL",)),
        ("ROOM4", ("OPERATION PHONE CALL",)),
        ("HGARA", ("KEEP COOL!",)),
        ("HGARA2", ("KEEP COOL!",)),
        ("HGARA3", ("KEEP COOL!",)),
        ("HOUSE1", ("FAMILY-MINDED",)),
        ("HOUSE2", ("FAMILY-MINDED",)),
        ("HOUSE3", ("FAMILY-MINDED",)),
        ("CAT10", ("TROUBLE IN THE CATERPILLAR ROOM",)),
        ("CAT11", ("TROUBLE IN THE CATERPILLAR ROOM",)),
        ("CAT12", ("TROUBLE IN THE CATERPILLAR ROOM",)),
        ("CAT13", ("TROUBLE IN THE CATERPILLAR ROOM",)),
        ("CAT14", ("TROUBLE IN THE CATERPILLAR ROOM",)),
        ("EXTE", ("GOODBYE WOODY",)),
        ("EXTE2", ("GOODBYE WOODY",)),
        ("EXTE1", ("GOODBYE WOODY",)),
        ("BUT1", ("STRAWBERRY SMELLS...",)),
        ("BUT2", ("STRAWBERRY SMELLS...",)),
        ("BUT3", ("STRAWBERRY SMELLS...",)),
        ("BUT4", ("STRAWBERRY SMELLS...",)),
        ("HBONN1", ("FIND THE COMPUTER",)),
        ("HBONN2", ("FIND THE COMPUTER",)),
        ("HBONN3", ("FIND THE COMPUTER",)),
        ("HBONN4", ("FIND THE COMPUTER",)),
        ("PLAF1", ("EYE IN THE SKY",)),
        ("PLAF2", ("EYE IN THE SKY",)),
        ("PLAF3", ("EYE IN THE SKY",)),
        ("JAIL1", ("RODEO RESCUE!",)),
        ("JAIL11", ("RODEO RESCUE!",)),
        ("DUMP1", ("CITY DUMP",)),
        ("CLAW1", ("THE CLAW!!!",)),
        ("CLAW2", ("THE CLAW!!!",)),
        ("TOPCAR", ("BACK HOME...",)),
        ("ROUND1", ("HOLD-UP!",)),
        ("ROUND2", ("SWITCHMAN",)),
        ("ROUND3", ("SAVE THE LADY",)),
        ("ROUND4", ("LOST IN GHOST TOWN",)),
        ("ROUND5", ("THE BLAZING INFERNO!",)),
        ("ADVEN1", ("THE BIG SHAKE!",)),
        ("ADVEN2", ("SPACE ROCKET THREAT",)),
        ("ADVEN3", ("SECRET BASE OF ZURG",)),
        ("ADVEN4", ("ZURGBOTS FACTORY",)),
        ("ADVEN5", ("LITTLE GREEN MEN",)),
        ("ALIENS1", ("RESCUE BUZZ LIGHTYEAR!",)),
        ("ALIENS2", ("ESCAPE!",)),
    )
