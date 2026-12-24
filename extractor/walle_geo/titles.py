"""In-game titles of the level packs, as on the game's loading screens, with their line breaks (~) as spaces. Several story
levels share one pack: HB_EARTH holds three, CO_PLANT and PZ_CHARM two each. Packs not listed (GLOBAL, MENU and
tests) keep their pack name only.

Order: the chapters (Chapters.tsc), each pack at its first one, then the other packs as in Levels.tsc; `order` sorts the
viewer's level list.
"""

# pack -> titles, in the order they are played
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
_BY_PACK = {pack: (position, titles) for position, (pack, titles) in enumerate(TITLES)}


def titles(pack):
    return list(_BY_PACK.get(pack.upper(), (None, ()))[1])


def order(pack):
    """Position in the list above; unlisted packs come after all listed ones."""
    return _BY_PACK.get(pack.upper(), (len(TITLES), ()))[0]
