"""What the game's story scripts say about missions and cutscenes. Read-only, from the game folder.

    GameTsc/Story/Levels.tsc   `AddLevel <level name> <pack name> ...`: levels and their packs
    GameTsc/Story/Events.tsc   `UnlockNeed MISSION <level> <mission> MISSION <level> <mission>`: prerequisites;
                               `UnlockNeed LEVEL <level> MISSION <level> <mission>`: missions that unlock a level;
                               `UnlockNeed ABILITY <name>`, `CHAPTERJUSTENDED <chapter>` and `GAMESTATE <state>`
                               followed by `MISSION <level> <mission>`: what completing that mission causes
                               (an ability, the end of a chapter, the end of the story or game)
    GameTsc/Story/Rtc.tsc      `AddRTC <scope> <scene> [NOSKIP ...]`: cutscenes, and which cannot be skipped
    MISSION_* tokens in Events, Chapters and Levels give the mission names, which the packs store only as hashes.

A mission is "required" when it advances the story (its property text has NEXTCHAPTER) or unlocks
a level, or is a prerequisite of such a mission, transitively. This is the unlock graph only: a
mission outside it may still be needed physically, for example to open a door. The ability, chapter
and game-state lines do not make a mission required; they are kept as `effects` and shown next to
it, because whether an ability is needed on a route is not in the scripts. Lines that name no mission
(`... ALWAYS`) are ignored.

Up and Toy Story 3 have the same scripts, but tell missions apart by chapter where WALL-E does by level
(`UnlockNeed CHAPTER <chapter> MISSION <chapter> <mission>`; Chapters.tsc gives the packs of a chapter). Ratatouille has
only Levels.tsc and Events.tsc, in the game folder itself. "Level" below stands for the chapter in Up and Toy Story 3.
"""
import os
import re

from .zouna_hash import zouna_hash

MISSION_TOKEN = re.compile(r"MISSION_[A-Za-z0-9_]+")


def _words(text):
    for line in text.splitlines():
        words = line.split("//")[0].split()
        if words:
            yield words


def _find(folder, *parts):
    """The path of `parts` below `folder`, matching names without regard to case (the PSP disc has upper
    case names); None when something is missing."""
    for part in parts:
        try:
            names = os.listdir(folder)
        except OSError:
            return None
        match = next((name for name in names if name.lower() == part.lower()), None)
        if match is None:
            return None
        folder = os.path.join(folder, match)
    return folder


def script_folder(game_dir, game):
    """The folder with the story scripts of `game` (games.Game) in a game install, or None when one of them is
    missing. Only the game's own `story_folder` is looked at."""
    folder = _find(game_dir, *game.story_folder)  # GAMETSC/STORY on the PSP disc
    if folder is None:
        return None
    paths = [_find(folder, name + ".tsc") for name in game.story_scripts]
    return folder if all(path is not None and os.path.isfile(path) for path in paths) else None


GAME_STATES = {"STORYENDED": "ends the story", "GAMEENDED": "ends the game (the epilogue)"}


class Story:
    def __init__(self, levels="", events="", chapters="", rtc="", by_chapter=False):
        self.level_of_pack = {}   # pack name -> level name, as in Levels.tsc
        for words in _words(levels):
            if words[0].lower() == "addlevel" and len(words) >= 3:
                self.level_of_pack.setdefault(words[2].upper(), words[1].upper())
        if by_chapter:            # -> chapter name, as in Chapters.tsc
            pack_of_level = {level: pack for pack, level in self.level_of_pack.items()}
            self.level_of_pack = {}
            for words in _words(chapters):
                at = {"addchapter": 4, "addchapterlevel": 2}.get(words[0].lower())
                if at is not None and len(words) > at:
                    level = words[at].upper()
                    self.level_of_pack.setdefault(pack_of_level.get(level, level), words[1].upper())
        self.mission_names = {zouna_hash(name): name.upper()
                              for name in MISSION_TOKEN.findall(events + "\n" + chapters + "\n" + levels)}
        self.prerequisites = {}   # (level, mission) -> {(level, mission)}
        self.level_unlocks = set()
        self.effects = {}         # (level, mission) -> what completing it causes, in words
        for words in _words(events):
            upper = [w.upper() for w in words]
            if upper[0] != "UNLOCKNEED":
                continue
            if len(upper) >= 7 and upper[1] == "MISSION" and upper[4] == "MISSION":
                self.prerequisites.setdefault((upper[2], upper[3]), set()).add((upper[5], upper[6]))
            elif len(upper) >= 6 and upper[1] in ("LEVEL", "CHAPTER") and upper[3] == "MISSION":
                self.level_unlocks.add((upper[4], upper[5]))
            elif len(upper) >= 6 and upper[1] in ("ABILITY", "CHAPTERJUSTENDED", "GAMESTATE") and upper[3] == "MISSION":
                effect = {"ABILITY": "unlocks the %s ability" % words[2].lower(),
                          "CHAPTERJUSTENDED": "ends chapter %s" % words[2],
                          "GAMESTATE": GAME_STATES.get(upper[2], "sets the game state %s" % words[2])}[upper[1]]
                listed = self.effects.setdefault((upper[4], upper[5]), [])
                if effect not in listed:
                    listed.append(effect)
        self.noskip = {}          # scene -> True / False, or absent when Rtc.tsc does not register it
        for words in _words(rtc):
            if words[0].lower() == "addrtc" and len(words) >= 3:
                scene = words[2].split("\\")[-1].upper()
                flag = "NOSKIP" in (w.upper() for w in words[3:])
                self.noskip[scene] = flag if self.noskip.get(scene, flag) == flag else None  # None: mixed
        self.story_missions = set()  # (level, mission) whose text has NEXTCHAPTER, from the packs
        self._required = None

    @classmethod
    def load(cls, game_dir, game):
        """Read the story scripts of a game install; None when they are not there."""
        folder = script_folder(game_dir, game)
        if folder is None:
            return None
        texts = {}
        for name in game.story_scripts:
            with open(_find(folder, name + ".tsc"), encoding="latin-1") as handle:
                texts[name.lower()] = handle.read()
        return cls(by_chapter=game.missions_by_chapter, **texts)

    def level(self, pack_name):
        return self.level_of_pack.get(pack_name.upper(), pack_name.upper())

    def mission(self, name_hash):
        return self.mission_names.get(name_hash)

    def effects_of(self, pack_name, mission):
        """What completing the mission causes, as short phrases (empty when the scripts say nothing)."""
        return list(self.effects.get((self.level(pack_name), mission), ()))

    def add_story_mission(self, pack_name, mission):
        self.story_missions.add((self.level(pack_name), mission))
        self._required = None

    def required(self, pack_name, mission):
        if self._required is None:
            required, stack = set(), list(self.story_missions | self.level_unlocks)
            while stack:
                key = stack.pop()
                if key not in required:
                    required.add(key)
                    stack.extend(self.prerequisites.get(key, ()))
            self._required = required
        return (self.level(pack_name), mission) in self._required
