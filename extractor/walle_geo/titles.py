"""In-game titles of the level packs. Several story levels share
one pack: HB_EARTH holds three, CO_PLANT and PZ_CHARM two each. Packs not listed (mini-game and
challenge rooms, GLOBAL, MENU) keep their pack name only.

Order: main story, then the extras, then the epilogue; `order` sorts the viewer's level list.
"""

# pack -> titles, in the order they are played
TITLES = (
    ("TU_EARTH", ("BnL Tune-Up",)),
    ("SL_TRUCK", ("Sandstorm Sprint",)),
    ("HB_EARTH", ("Home Sweet Home", "Trash Sweet Trash", "Epilogue")),
    ("CO_PLANT", ("Work Day", "Restoring Order")),
    ("CO_PLAHI", ("Hidden Treasure",)),
    ("PZ_CHARM", ("Shipyard", "Back to Shipyard")),
    ("WO_EARTH", ("Taking Flight",)),
    ("SL_SHIP", ("Surprise Departure",)),
    ("MG_SHIP", ("Stowaway to Space",)),
    ("PU_CAPT", ("EVE Pursuit",)),
    ("MG_MO1", ("Clean Getaway",)),
    ("TU_AXIOM", ("Life on the Axiom",)),
    ("PZ_ERASE", ("Robot Rescue",)),
    ("MG_FROG", ("Human Highway",)),
    ("MG_POD", ("Pod Blaster",)),
    ("WO_SPACE", ("Cosmic Speedway",)),
    ("MG_MO2", ("Rogue Robots",)),
    ("SL_JUNK", ("Trash Shoot",)),
    ("CO_JUNK", ("Fixing Eve",)),
    ("PZ_BOSS", ("Holo-Detector Dash",)),
    ("MG_BUTT", ("A Robot's Last Stand",)),
    ("WO_FINAL", ("Home Coming",)),
    ("PG_TANK", ("Tanker Playground",)),
    ("PG_ERASE", ("Repair Ward Playground",)),
    ("WO_AXIOM", ("Lido-Deck Dash",)),
    ("HB_AXIOM", ("Docking Bay",)),
)
_BY_PACK = {pack: (position, titles) for position, (pack, titles) in enumerate(TITLES)}


def titles(pack):
    return list(_BY_PACK.get(pack.upper(), (None, ()))[1])


def order(pack):
    """Position in the list above; unlisted packs come after all listed ones."""
    return _BY_PACK.get(pack.upper(), (len(TITLES), ()))[0]
