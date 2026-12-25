"""What a folder the user picked holds: a game build's WORLD folder, or the folder around it.

The viewer's first-run screen asks for the WORLD folder of a PC game and, optionally,
of a PSP game. For the PC the game folder is accepted too; for the PSP its data folder (`PSP_GAME/USRDIR` of the
disc, which holds WORLD and GameTsc) and the disc's root folder. Only WORLD/*.DPC (PC) or WORLD/*.DPP or *.DPS (PSP) are
needed, and, for mission and cutscene names, the story scripts in GameTsc/Story next to WORLD (Ratatouille: Levels.tsc
and Events.tsc next to WORLD). No executable is needed: the pack header's version says which build the data is, and
every pack is checked for it before anything is extracted.

`inspect(path, platform)` returns a dict that the command line prints as JSON for the viewer:
    ok          True when extraction can start
    platform    "pc" or "psp", the build that was looked for
    problem     None, or a short code: missing, not_a_folder, unreadable, no_world, no_packs, wrong_version,
                other_build (the packs of the other build: a PSP folder in the PC slot or the other way round)
    message     the reason in words, for the user (None when ok)
    game_dir    the folder that holds WORLD (and GameTsc), or None
    packs       number of level packs found
    games       names of the games they belong to (one, unless packs were mixed by hand)
    story       True when the story scripts are there (mission and cutscene names)
    other_version  names of packs whose version no game in `games` has for that build
"""
import os

from . import bigfile, config, games, story

BUILDS = {
    "pc": {"extension": config.LEVEL_EXTENSION, "name": "PC",
           "example": "CO_PLANT.DPC"},
    "psp": {"extension": config.PSP_LEVEL_EXTENSION, "name": "PSP",
            "example": "CO_PLANT.DPP"},
}
OTHER = {"pc": "psp", "psp": "pc"}


# What this extractor can read, for the messages: "Ratatouille (PC), WALL-E (PC, PSP), ...".
READS = "Supported: %s." % ", ".join(
    "%s (%s)" % (game.name, ", ".join(BUILDS[platform]["name"] for platform in game.versions)) for game in games.GAMES)


def find_world(path):
    """(game_dir, world_dir) for a picked folder: the WORLD folder itself (any letter case), a folder that holds
    one, or a PSP disc's root (PSP_GAME/USRDIR/WORLD). Raises OSError when the folder cannot be read; returns
    (None, None) when none of these."""
    path = os.path.abspath(path)
    if os.path.basename(path).upper() == config.LEVEL_FOLDER:
        os.listdir(path)  # raises OSError when it cannot be read
        return os.path.dirname(path), path
    for parts in ((), ("PSP_GAME", "USRDIR")):
        folder = path
        for part in parts:
            match = [name for name in os.listdir(folder) if name.upper() == part] if os.path.isdir(folder) else []
            if not match:
                break
            folder = os.path.join(folder, match[0])
        else:
            for name in os.listdir(folder):
                candidate = os.path.join(folder, name)
                if name.upper() == config.LEVEL_FOLDER and os.path.isdir(candidate):
                    return folder, candidate
    return None, None


def inspect(path, platform="pc"):
    build = BUILDS[platform]
    result = {"ok": False, "platform": platform, "problem": None, "message": None, "game_dir": None, "packs": 0,
              "story": False, "games": [], "other_version": []}

    def refuse(problem, message):
        result["problem"], result["message"] = problem, message
        return result

    if not path or not os.path.exists(path):
        return refuse("missing", "That folder does not exist.")
    if not os.path.isdir(path):
        return refuse("not_a_folder", "That is a file, not a folder. Pick the game's WORLD folder.")
    try:
        game_dir, world = find_world(path)
    except OSError as error:
        return refuse("unreadable", "That folder cannot be read: %s" % (error.strerror or error))
    if world is None:
        where = ("the WORLD folder of the game install (it holds files such as CO_PLANT.DPC)" if platform == "pc" else
                 "the PSP disc's PSP_GAME/USRDIR folder or its WORLD folder (it holds files such as CO_PLANT.DPP)")
        return refuse("no_world", "This is not a WORLD folder, and it holds no WORLD folder. Pick %s." % where)
    result["game_dir"] = game_dir
    try:
        packs = config.pack_names(world, build["extension"])
        others = [] if packs else config.pack_names(world, BUILDS[OTHER[platform]]["extension"])
    except OSError as error:
        return refuse("unreadable", "The WORLD folder cannot be read: %s" % (error.strerror or error))
    result["packs"] = len(packs)
    if not packs:
        if others:
            hint = ("Add it with \"Add the PSP's folder\" instead; the PC game's WORLD folder goes here."
                    if platform == "pc" else "Pick it as the PC game's folder instead; the PSP's folder goes here.")
            return refuse("other_build", "This WORLD folder holds the %s build's levels (for example %s). %s"
                          % (BUILDS[OTHER[platform]]["name"], others[0], hint))
        try:
            foreign = [name for name in os.listdir(world) if os.path.splitext(name)[1].lower() == ".dps"]
        except OSError:
            foreign = []
        if foreign:
            return refuse("wrong_version", "This version of the game is not supported (%s). %s" % (foreign[0], READS))
        return refuse("no_packs", "The WORLD folder holds no level packs (%s files)." % build["extension"].upper())
    try:
        found = {name: games.of_version(bigfile.read_version(os.path.join(world, name))) for name in packs}
    except OSError as error:
        return refuse("unreadable", "A level pack cannot be read: %s" % (error.strerror or error))
    result["other_version"] = [name for name in packs if found[name] is None or found[name].platform != platform]
    if result["other_version"]:
        return refuse("wrong_version", "This version of the game is not supported (%s). %s"
                      % (result["other_version"][0], READS))
    present = [game for game in dict.fromkeys(found.values())]
    result["games"] = [game.name for game in present]
    result["story"] = all(story.script_folder(game_dir, game) for game in present)
    result["ok"] = True
    return result
