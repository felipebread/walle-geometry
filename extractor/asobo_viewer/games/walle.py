"""WALL-E (2008), PC and PSP. Its decoders are `formats`, `textures` and `story`, which `Game` uses."""
from .base import VERSION_TAIL, Game


class WallE(Game):
    name = "WALL-E"
    suffix = ".WALLE"
    versions = {"pc": "v1.291.03.06" + VERSION_TAIL, "psp": "v1.291.03.01" + VERSION_TAIL}
    links_name_object = True

    # The titles of the loading screens, with line breaks (~) as spaces. Some packs hold several levels. Order: the
    # chapters (Chapters.tsc), each pack at its first one, then the other packs as in Levels.tsc.
    TITLES = (
        ("TU_EARTH", ("BnL TUNE-UP",)),
        ("SL_TRUCK", ("SANDSTORM SPRINT",)),
        ("HB_EARTH", ("HOME SWEET HOME", "TRUCK SWEET TRUCK", "EPILOGUE")),
        ("CO_PLANT", ("WORK DAY", "RESTORING ORDER")),
        ("CO_PLAHI", ("HIDDEN TREASURE",)),
        ("PZ_CHARM", ("SHIPYARD", "BACK TO SHIPYARD")),
        ("PG_TANK", ("TANKER PLAYGROUND",)),
        ("WO_EARTH", ("TAKING FLIGHT",)),
        ("SL_SHIP", ("SURPRISE DEPARTURE",)),
        ("MG_SHIP", ("STOWAWAY TO SPACE", "SPACESHIP SHOOTOUT")),
        ("PU_CAPT", ("EVE PURSUIT",)),
        ("MG_MO1", ("CLEAN GETAWAY",)),
        ("TU_AXIOM", ("LIFE ON THE AXIOM",)),
        ("PZ_ERASE", ("ROBOT RESCUE",)),
        ("PG_ERASE", ("REPAIR-WARD PLAYGROUND",)),
        ("MG_FROG", ("HUMAN HIGHWAY",)),
        ("MG_POD", ("POD BLASTER",)),
        ("WO_SPACE", ("COSMIC SPEEDWAY",)),
        ("MG_MO2", ("ROGUE ROBOTS",)),
        ("SL_JUNK", ("TRASH SHOOT",)),
        ("CO_JUNK", ("FIXING EVE",)),
        ("PZ_BOSS", ("HOLO-DETECTOR DASH",)),
        ("MG_BUTT", ("A ROBOT'S LAST STAND",)),
        ("WO_FINAL", ("HOME COMING",)),
        ("WO_AXIOM", ("LIDO-DECK DASH",)),
        ("WO_EXTIN", ("HIGH SPEED FLIGHT",)),
        ("HB_AXIOM", ("DOCKING BAY",)),
        ("PG_HUB", ("PLANT COLLECTION",)),
        ("MP_RACE", ("WALL*E'S RACE",)),
        ("MP_FROG", ("HEAVY TRAFFIC",)),
        ("MP_SHOOT", ("SPACESHIP SHOOTOUT",)),
        ("CH_EXAMP", ("PATTERN PUZZLE",)),
        ("CH_SHOOT", ("SWITCH PUZZLE",)),
        ("CH_SIMON", ("MEMORY PUZZLE",)),
        ("CH_MEMO", ("COLOR-MATCH PUZZLE",)),
    )
