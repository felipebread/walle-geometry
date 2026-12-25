"""The extraction run. The command line and the GUI both call `extract_levels` and nothing else,
so they write the same files.

Output folder contents:
    <LEVEL>.json    one level file per level (levelfile.py), named as level_name says
    manifest.json   the levels present, for the viewer's level list
    coverage.json   per level and in total: what was drawn and what was not

The two index files are rebuilt from the level files in the folder at the end of every run,
also after an interrupted one, so they never describe anything but what is on disk.

The extractor replaces only files it wrote itself. Before a run starts, it refuses a folder where one of the files it
would write (the index files, a level's file) exists and is not one of its own, so a folder picked by mistake loses
nothing. A level that fails is left out of the index: its earlier file, from an earlier run, possibly of another copy
of the game, is kept beside it as <LEVEL>.json.previous rather than listed as if it were this run's.
"""
import contextlib
import hashlib
import json
import os
import struct
import tempfile
import time

from . import LEVEL_MARKER_KEY as LEVEL_MARKER
from . import bigfile, config, games, levelfile, scene, story

LOCK_NAME = ".extractor.lock"
PREVIOUS_SUFFIX = ".previous"  # NAME.json.previous: the earlier file of a level whose extraction failed
MANIFEST_NAME = "manifest.json"
COVERAGE_NAME = "coverage.json"
MANIFEST_KEY = "walle_geo_manifest"
COVERAGE_KEY = "walle_geo_coverage"
TOTAL_KEYS = ("nodes", "nodes_drawn", "nodes_invisible", "meshes_written", "vertices", "triangles",
              "triangles_invisible")


class LevelResult:
    def __init__(self, name):
        self.name = name
        self.error = None
        self.file = None
        self.size = 0
        self.seconds = 0.0
        self.coverage = None
        self.set_aside = None  # for a failed level: the name its earlier file was kept under, out of the index

    @property
    def ok(self):
        return self.error is None


class RunSummary:
    def __init__(self, output_dir):
        self.output_dir = output_dir
        self.results = []
        self.cancelled = False
        self.ignored_files = []   # .json files in the output folder that are not usable level files
        self.index_error = None   # why manifest.json and coverage.json could not be written

    @property
    def failed(self):
        return [result for result in self.results if not result.ok]

    @property
    def ok(self):
        return not self.failed and self.index_error is None


PSP_SUFFIX = ".PSP"


def pack_name(pack_path):
    return os.path.splitext(os.path.basename(pack_path))[0].upper()


def level_name(pack_path):
    """The level's name in the output: the pack name, then the game's suffix, then `.PSP` for a PSP
    pack: CT.RAT, CO_PLANT.WALLE, CO_PLANT.WALLE.PSP. Games and builds share pack names and must not share a file."""
    game = _game_of(pack_path)
    return (pack_name(pack_path) + (game.suffix if game else "")
            + (PSP_SUFFIX if _platform_of(pack_path) == "psp" else ""))


def _game_of(pack_path):
    """The game (games.Game) of a pack, or None for one that cannot be read, which fails on its own when it is
    extracted."""
    try:
        return games.of_version(bigfile.read_version(pack_path))
    except OSError:
        return None


def _suffix_of(pack_path):
    game = _game_of(pack_path)
    return game.suffix if game else ""


def base_name(name, game):
    """The pack name behind a level name of `game`: CO_PLANT.WALLE.PSP -> CO_PLANT. Version 1.2 wrote WALL-E's levels
    without the game's suffix."""
    for suffix in (PSP_SUFFIX, game.suffix):
        if suffix and name.upper().endswith(suffix):
            name = name[:-len(suffix)]
    return name


def available_levels(cfg, platform=None):
    """Level names (level_name) found in the game folders, mapped to their pack paths. `platform` ("pc" or "psp")
    keeps one build's levels only."""
    packs = []
    if platform in (None, "pc"):
        packs += config.level_packs(cfg)
    if platform in (None, "psp"):
        packs += config.psp_level_packs(cfg)
    return {level_name(path): path for path in packs}


def _write(path, data):
    """Replace `path` in one step; a failed write leaves neither a partial file nor a temporary one. The temporary
    file gets a new name of its own (created only if no file has it), so no other file is ever overwritten."""
    handle, temporary = tempfile.mkstemp(prefix=os.path.basename(path) + ".", suffix=".tmp", dir=os.path.dirname(path))
    try:
        with os.fdopen(handle, "wb") as stream:
            stream.write(data)
        os.replace(temporary, path)
    except OSError:
        try:
            os.remove(temporary)
        except OSError:
            pass
        raise


def is_level_file(path):
    """True when the file starts as every level file does, with the marker key (any schema version)."""
    try:
        with open(path, "rb") as handle:
            head = handle.read(64).lstrip()
    except OSError:
        return False
    return head[:1] == b"{" and head[1:].lstrip().startswith(b'"' + LEVEL_MARKER.encode("ascii") + b'"')


def _is_own_index(path, key):
    try:
        with open(path, "rb") as handle:
            return key in json.loads(handle.read().decode("utf-8"))
    except (OSError, ValueError, TypeError, UnicodeDecodeError):
        return False


def foreign_files(output_dir, names=()):
    """The files in `output_dir` that a run writing the levels `names` would replace and that this extractor did not
    write: an index file that is not its own, or a level's file (or its `.previous`) that is not a level file. A folder
    in such a place is left out: writing there fails for that one level and destroys nothing."""
    found = []
    for name, key in ((MANIFEST_NAME, MANIFEST_KEY), (COVERAGE_NAME, COVERAGE_KEY)):
        path = os.path.join(output_dir, name)
        if os.path.isfile(path) and not _is_own_index(path, key):
            found.append(name)
    for level in names:
        for name in (level + ".json", level + ".json" + PREVIOUS_SUFFIX):
            path = os.path.join(output_dir, name)
            if os.path.isfile(path) and not is_level_file(path):
                found.append(name)
    return found


def check_foreign_files(output_dir, names=()):
    """Raise config.ConfigError when a run would replace files of someone else's (see foreign_files)."""
    found = foreign_files(output_dir, names)
    if found:
        shown = ", ".join(found[:5]) + (" and %d more" % (len(found) - 5) if len(found) > 5 else "")
        raise config.ConfigError("The output folder %s already holds files that the extractor did not write and would "
                                 "replace: %s. Pick an empty folder, or the folder that holds the extracted levels."
                                 % (output_dir, shown))


def installed_games(cfg):
    """The games in the game folders: {games.Game: (folder, paths of its packs)}. PC and PSP builds are apart, as each
    has its own scripts."""
    found = {}
    for folder, packs in ((cfg.game_dir, config.level_packs(cfg)), (cfg.psp_dir, config.psp_level_packs(cfg))):
        for path in packs:
            game = _game_of(path)
            if game is not None:
                found.setdefault(game, (folder, []))[1].append(path)
    return found


def has_story(cfg):
    """True when the story scripts of any of the games are there."""
    return any(story.script_folder(folder, game) for game, (folder, _packs) in installed_games(cfg).items())


def load_story(game, folder, packs):
    """The story scripts of a game install, with the missions that advance the story collected
    from every level pack (a mission in one level can be the prerequisite of one in another).
    None when the scripts are missing; then mission names and required/optional stay unknown."""
    found = story.Story.load(folder, game)
    if found is None:
        return None
    for path in packs:
        try:
            for mission in scene.story_missions(bigfile.BigFile.read(path), found):
                found.add_story_mission(pack_name(path), mission)
        except (OSError, ValueError):
            continue  # an unreadable pack fails on its own when it is extracted
    return found


def _platform_of(pack_path):
    return "psp" if pack_path.lower().endswith((config.PSP_LEVEL_EXTENSION, config.PSP_OTHER_EXTENSION)) else "pc"


def extract_one(pack_path, output_dir, story_scripts=None):
    result = LevelResult(level_name(pack_path))
    started = time.perf_counter()
    try:
        with open(pack_path, "rb") as handle:
            data = handle.read()
        level = scene.build_level(bigfile.BigFile(data), pack_name(pack_path), hashlib.sha256(data).hexdigest(),
                                  story_scripts, result.name)
        encoded = levelfile.dumps(level)
        result.file = result.name + ".json"
        _write(os.path.join(output_dir, result.file), encoded)
        result.size = len(encoded)
        result.coverage = level["coverage"]
    except (OSError, ValueError, struct.error) as error:  # PackError and FormatError are ValueErrors
        result.error = str(error) or type(error).__name__
        result.set_aside = _set_aside(output_dir, result.name + ".json")
    result.seconds = time.perf_counter() - started
    return result


def _set_aside(output_dir, file_name):
    """Keep the earlier file of a level that failed as NAME.json.previous, out of the index (the run checked first that
    a file there is a level file). Returns the new name, or None when there was no earlier file or it stays."""
    path = os.path.join(output_dir, file_name)
    if not os.path.isfile(path) or not is_level_file(path):
        return None
    try:
        os.replace(path, path + PREVIOUS_SUFFIX)
    except OSError:
        return None
    return file_name + PREVIOUS_SUFFIX


def failure_text(result):
    """Why a level failed, for the user; None for a level that was written."""
    if result.ok:
        return None
    if result.set_aside:
        return "%s (its earlier file, from an earlier extraction, is kept as %s and no longer listed)" % (
            result.error, result.set_aside)
    return result.error


def _totals(levels):
    """Sum the coverage of several levels. Raises KeyError or TypeError for a coverage that
    does not have the shape this version writes."""
    totals = {key: 0 for key in TOTAL_KEYS}
    totals["levels"] = len(levels)
    by_class, problems = {}, {}
    for coverage in levels.values():
        for key in TOTAL_KEYS:
            totals[key] += coverage[key]
        for label, row in coverage["by_class"].items():
            total = by_class.setdefault(label, {"nodes": 0, "drawn": 0})
            total["nodes"] += row["nodes"]
            total["drawn"] += row["drawn"]
        for key, value in coverage["problems"].items():
            problems[key] = problems.get(key, 0) + value
    totals["by_class"] = {label: by_class[label] for label in sorted(by_class)}
    totals["problems"] = {key: problems[key] for key in sorted(problems)}
    return totals


def _read_levels(output_dir):
    """The usable level files in a folder as {level: (file, bytes, coverage)}, plus the names of
    .json files that are not one (unreadable, another schema, or named differently from their level)."""
    levels, ignored = {}, []
    for name in sorted(os.listdir(output_dir)):
        if not name.lower().endswith(".json") or name in (MANIFEST_NAME, COVERAGE_NAME):
            continue
        path = os.path.join(output_dir, name)
        try:
            with open(path, "rb") as handle:
                level = levelfile.loads(handle.read())
            coverage = level["coverage"]
            if level["level"] + ".json" != name:
                raise ValueError("the file name does not match the level name")
            _totals({name: coverage})
            levels[level["level"]] = (name, os.path.getsize(path), coverage, list(level.get("titles", [])),
                                      level.get("platform", "pc"), games.BY_NAME[level.get("game", games.WallE.name)])
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            ignored.append(name)
    # A level written by 1.2 (WALL-E's, without the suffix) gives way to a newer file of it.
    current = {(game, platform, base_name(name, game)) for name, (*_rest, platform, game) in levels.items()
               if game.suffix in name}
    return {name: level for name, level in levels.items()
            if level[5].suffix in name or (level[5], level[4], base_name(name, level[5])) not in current}, ignored


def _write_indexes(output_dir):
    """Rebuild manifest.json and coverage.json from the level files present. Returns the ignored files."""
    levels, ignored = _read_levels(output_dir)
    manifest = {name: {"file": levels[name][0], "bytes": levels[name][1], "nodes": levels[name][2]["nodes"],
                       "nodes_drawn": levels[name][2]["nodes_drawn"], "triangles": levels[name][2]["triangles"],
                       "triggers": levels[name][2].get("triggers", 0), "titles": levels[name][3],
                       "platform": levels[name][4], "game": levels[name][5].name,
                       "order": games.order(levels[name][5], base_name(name, levels[name][5]))}
                for name in sorted(levels)}
    coverage = {name: levels[name][2] for name in sorted(levels)}
    _write(os.path.join(output_dir, MANIFEST_NAME),
           (json.dumps({MANIFEST_KEY: 1, "levels": manifest}, indent=1) + "\n").encode("utf-8"))
    _write(os.path.join(output_dir, COVERAGE_NAME),
           (json.dumps({COVERAGE_KEY: 1, "totals": _totals(coverage), "levels": coverage}, indent=1) + "\n")
           .encode("utf-8"))
    return ignored


@contextlib.contextmanager
def folder_lock(folder):
    """Hold the output folder for one extractor at a time. Two runs writing the same files would clash (each
    level file is written through `NAME.json.tmp`), so a second run is refused while the first is alive, also
    when the first is a run of an earlier viewer window that is still finishing. The lock is the operating
    system's (a byte of `.extractor.lock` held by the process), so it goes away with the process, however it
    ends. The file holds nothing; the run that held the lock removes it again at its end (where another run
    already has it open, the removal fails and the file stays, harmlessly). A file of that name that holds something
    is not the extractor's and is never removed."""
    path = os.path.join(folder, LOCK_NAME)
    try:
        handle = open(path, "a+b")
    except OSError as error:
        raise config.ConfigError("The output folder %s cannot be written to: %s" % (folder, error.strerror or error))
    held = False
    try:
        try:
            if os.name == "nt":
                import msvcrt
                handle.seek(0)
                msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            held = True
        except OSError:
            raise config.ConfigError("Another extraction is writing into %s (perhaps one that is still finishing). "
                                     "Wait a moment and try again." % folder)
        yield
    finally:
        handle.close()  # releases the lock
        if held:        # never remove the file of a run that still holds it
            try:
                if os.path.getsize(path) == 0:
                    os.remove(path)
            except OSError:
                pass


def rebuild_indexes(folder):
    """Rebuild manifest.json and coverage.json of a folder from the level files in it (for a run that was
    stopped hard, before it could). Raises config.ConfigError when the folder holds no level file of this version.
    Returns the names of .json files that were left out."""
    if not os.path.isdir(folder):
        raise config.ConfigError("%s is not a folder." % folder)
    with folder_lock(folder):
        levels, _ignored = _read_levels(folder)
        if not levels:
            raise config.ConfigError("%s holds no level files of this version." % folder)
        check_foreign_files(folder)
        return _write_indexes(folder)


def extract_levels(cfg, names=None, on_event=None, cancelled=None):
    """Extract the named levels (all levels when `names` is None) into cfg.output_dir.

    `on_event(kind, payload)` is called with ("level_start", (name, position, total)),
    ("level_done", (LevelResult, position, total)) and ("finished", RunSummary).
    `cancelled()` is polled between levels. Raises config.ConfigError for unusable settings,
    unknown level names or an output folder that cannot be created; a level that fails to read
    or write is reported in its LevelResult.
    """
    notify = on_event or (lambda kind, payload: None)
    config.check_output_dir(cfg)
    levels = available_levels(cfg)
    if not levels:
        raise config.ConfigError("No level packs were found in %s." % os.path.join(cfg.game_dir or cfg.psp_dir,
                                                                                  config.LEVEL_FOLDER))
    if names is None:
        chosen = sorted(levels)
    else:
        # The game's suffix may be left out; the name then stands for that level of every game it is in.
        matches = {name: [level for level, path in levels.items()
                          if name.upper() in (level, level.replace(_suffix_of(path), "", 1))] for name in names}
        chosen = [level for name in names for level in matches[name]]
        unknown = [name for name in names if not matches[name]]
        if unknown:
            raise config.ConfigError("Unknown level(s): %s. Known levels: %s."
                                     % (", ".join(unknown), ", ".join(sorted(levels))))
        chosen = sorted(set(chosen))
    try:
        os.makedirs(cfg.output_dir, exist_ok=True)
    except OSError as error:
        raise config.ConfigError("The output folder %s cannot be created: %s"
                                 % (cfg.output_dir, error.strerror or error))
    summary = RunSummary(cfg.output_dir)
    with folder_lock(cfg.output_dir):
        check_foreign_files(cfg.output_dir, chosen)  # before anything is written
        story_scripts = {game: load_story(game, folder, packs)
                         for game, (folder, packs) in installed_games(cfg).items()}
        try:
            for position, name in enumerate(chosen, 1):
                if cancelled is not None and cancelled():
                    summary.cancelled = True
                    break
                notify("level_start", (name, position, len(chosen)))
                result = extract_one(levels[name], cfg.output_dir, story_scripts.get(_game_of(levels[name])))
                summary.results.append(result)
                notify("level_done", (result, position, len(chosen)))
        finally:
            # Also after Ctrl+C or an unexpected error: the indexes must match the level files on disk.
            try:
                summary.ignored_files = _write_indexes(cfg.output_dir)
            except OSError as error:
                summary.index_error = str(error)
    notify("finished", summary)
    return summary


# ----------------------------------------------------------------------------- shared wording
def result_line(result):
    if not result.ok:
        return "%-20s FAILED: %s" % (result.name, failure_text(result))
    c = result.coverage
    return "%-20s %5d of %5d nodes drawn, %4d meshes, %7d triangles, %6.2f MB, %4.1f s" % (
        result.name, c["nodes_drawn"], c["nodes"], c["meshes_written"], c["triangles"],
        result.size / 1e6, result.seconds)


def summary_lines(summary):
    good = [result for result in summary.results if result.ok]
    lines = []
    if summary.cancelled:
        lines.append("Cancelled after %d level(s)." % len(summary.results))
    lines.append("%d level(s) written to %s" % (len(good), summary.output_dir))
    if summary.failed:
        lines.append("%d level(s) failed: %s" % (len(summary.failed), ", ".join(r.name for r in summary.failed)))
    if summary.index_error:
        lines.append("%s and %s could not be written: %s" % (MANIFEST_NAME, COVERAGE_NAME, summary.index_error))
    if summary.ignored_files:
        lines.append("Left out of the index files, because they are not level files of this version: %s"
                     % ", ".join(summary.ignored_files))
    totals = _totals({result.name: result.coverage for result in good})
    if good:
        lines.append("Drawn: %d of %d nodes, %d triangles." % (totals["nodes_drawn"], totals["nodes"],
                                                               totals["triangles"]))
        if totals["nodes_invisible"]:
            lines.append("  of these, invisible shadow or volume meshes: %d nodes, %d triangles"
                         % (totals["nodes_invisible"], totals["triangles_invisible"]))
        missing = [(row["nodes"] - row["drawn"], label) for label, row in totals["by_class"].items()
                   if row["nodes"] > row["drawn"] and label != scene.NO_OBJECT]
        if missing:
            lines.append("Not drawn yet, by class of the node's object:")
            lines.extend("  %6d  %s" % item for item in sorted(missing, reverse=True))
        for key, value in totals["problems"].items():
            lines.append("  note: %s = %d" % (key, value))
    return lines
