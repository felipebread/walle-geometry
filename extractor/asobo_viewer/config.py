"""Local settings: where the game is installed and where extracted data goes.

Settings come from `local.config.json` in the repository root, when there is one (git-ignored). The environment
variable ASOBO_VIEWER_GAME_DIR overrides `game_dir`. Relative paths are resolved against the repository root. The GUI reads
and writes the same file. The command line's --game, --psp and --out replace the file.

The PSP build is optional: `psp_dir` (or ASOBO_VIEWER_PSP_DIR) is the folder that holds its WORLD and GameTsc
folders (PSP_GAME/USRDIR of the disc). When set, its levels are extracted as well; their names end in .PSP.

In the installed viewer this extractor is `resources/extractor`, beside the program's `app.asar`. There the level
files go by default to `levelData` beside the program, the folder the viewer reads (and the uninstaller asks about).
"""
import json
import os

from . import bigfile, games

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
CONFIG_NAME = "local.config.json"
EXAMPLE_NAME = "local.config.example.json"
DEFAULT_OUTPUT = "levelData"
# Folders inside the repository that git ignores, so extracted data may be written there.
IGNORED_OUTPUT_ROOTS = ("levelData", "local", "level_data")  # level_data: the folder's earlier name, still git-ignored
LEVEL_FOLDER = "WORLD"
LEVEL_EXTENSION = ".dpc"      # PC build
PSP_LEVEL_EXTENSION = ".dpp"  # PSP build
PSP_OTHER_EXTENSION = ".dps"  # PSP packs of Up; the PS2 builds use it too, and are not supported


class ConfigError(Exception):
    """A setting is missing or unusable. The message says what to change."""


class NoGameFolderError(ConfigError):
    """Neither a PC nor a PSP game folder is set. The command line words its own advice (--game, --psp)."""


def packaged_program(root=REPO_ROOT):
    """The installed viewer's folder when this extractor ships inside it (its root, `resources`, holds the program's
    `app.asar`), else None."""
    return os.path.dirname(root) if os.path.isfile(os.path.join(root, "app.asar")) else None


def settings_file_hint(root=REPO_ROOT):
    """How to set the game folder in a settings file, where this copy has the example file to start from (a
    source checkout); empty in the installed viewer, which has none."""
    if not os.path.isfile(os.path.join(root, EXAMPLE_NAME)):
        return ""
    return (" It can also come from %s (a copy of %s with \"game_dir\" set) or from ASOBO_VIEWER_GAME_DIR."
            % (CONFIG_NAME, EXAMPLE_NAME))


class Config:
    def __init__(self, game_dir, output_dir, source, psp_dir=None):
        self.game_dir = game_dir  # the PC game folder, or None when only the PSP build is used
        self.output_dir = output_dir
        self.source = source  # where game_dir came from, for messages
        self.psp_dir = psp_dir    # the PSP build's data folder (holds WORLD and GameTsc), or None


def _real(path):
    # realpath follows junctions, symbolic links, substituted drives and short names, so two
    # spellings of one place compare equal. It also works for a path that does not exist yet.
    return os.path.normcase(os.path.realpath(path))


def _inside(path, folder):
    """True when `path` is `folder` or lies below it, however either one is spelled."""
    path, folder = _real(path), _real(folder)
    try:
        return os.path.commonpath([path, folder]) == folder
    except ValueError:  # different drives
        return False


def check_output_dir(cfg):
    for folder in (cfg.game_dir, cfg.psp_dir):
        if folder and _inside(cfg.output_dir, folder):
            raise ConfigError("The output folder is inside the game folder. The extractor never writes "
                              "into the game install; choose another folder.")


def make(game_dir, output_dir=None, root=REPO_ROOT, source="the given folders", psp_dir=None):
    """Check the folders and resolve them to absolute paths. `psp_dir` is optional; `game_dir` may be
    empty when `psp_dir` is given (PSP levels only)."""
    has_pc = isinstance(game_dir, str) and bool(game_dir.strip())
    has_psp = isinstance(psp_dir, str) and bool(psp_dir.strip())
    if not has_pc and not has_psp:
        raise NoGameFolderError("No game folder is set." + settings_file_hint(root))
    if game_dir is not None and not isinstance(game_dir, str) or psp_dir is not None and not isinstance(psp_dir, str):
        raise ConfigError("\"game_dir\" and \"psp_dir\" must be text paths.")
    output = DEFAULT_OUTPUT if output_dir is None or output_dir == "" else output_dir
    if not isinstance(output, str):
        raise ConfigError("\"output_dir\" must be a text path.")
    program = packaged_program(root)
    # A relative output folder is relative to the repository, or in the installed viewer to the program's folder.
    resolved = os.path.abspath(os.path.join(program or root, output.strip()))
    if program is None and _inside(resolved, root) and not any(_inside(resolved, os.path.join(root, name))
                                                               for name in IGNORED_OUTPUT_ROOTS):
        raise ConfigError("The output folder is inside the repository but not under a git-ignored folder (%s). "
                          "Extracted game data must never be where git can pick it up."
                          % ", ".join(name + "/" for name in IGNORED_OUTPUT_ROOTS))
    cfg = Config(os.path.abspath(os.path.join(root, game_dir.strip())) if has_pc else None, resolved, source,
                 os.path.abspath(os.path.join(root, psp_dir.strip())) if has_psp else None)
    check_output_dir(cfg)
    return cfg


def read_file(root=REPO_ROOT):
    """The raw contents of local.config.json, or {} when there is none."""
    path = os.path.join(root, CONFIG_NAME)
    if not os.path.exists(path):
        return {}
    try:
        with open(path, encoding="utf-8-sig") as handle:  # tolerate the byte-order mark some editors add
            data = json.load(handle)
    except ValueError as error:
        raise ConfigError("%s is not valid JSON: %s" % (CONFIG_NAME, error))
    if not isinstance(data, dict):
        raise ConfigError("%s must hold a JSON object." % CONFIG_NAME)
    return data


def stored(root=REPO_ROOT, environ=None):
    """The settings as written, before any checking: (game_dir, output_dir, source of game_dir).
    Both front ends start from this, so ASOBO_VIEWER_GAME_DIR overrides the file for both."""
    environ = os.environ if environ is None else environ
    data = read_file(root)
    if environ.get("ASOBO_VIEWER_GAME_DIR"):
        return environ["ASOBO_VIEWER_GAME_DIR"], data.get("output_dir"), "ASOBO_VIEWER_GAME_DIR"
    return data.get("game_dir"), data.get("output_dir"), CONFIG_NAME


def stored_psp(root=REPO_ROOT, environ=None):
    """The PSP data folder as written (ASOBO_VIEWER_PSP_DIR overrides the file), or None."""
    environ = os.environ if environ is None else environ
    value = environ.get("ASOBO_VIEWER_PSP_DIR") or read_file(root).get("psp_dir")
    return value if isinstance(value, str) and value.strip() else None


def load(root=REPO_ROOT, environ=None):
    game_dir, output_dir, source = stored(root, environ)
    return make(game_dir, output_dir, root, source, stored_psp(root, environ))


def save(game_dir, output_dir, root=REPO_ROOT, psp_dir=None):
    """Store the folders in local.config.json, keeping any other keys it holds. An empty `psp_dir`
    removes the key; `None` leaves it as it is."""
    try:
        data = read_file(root)
    except ConfigError:
        data = {}
    data["game_dir"] = game_dir
    data["output_dir"] = output_dir
    if psp_dir is not None:
        if psp_dir.strip():
            data["psp_dir"] = psp_dir
        else:
            data.pop("psp_dir", None)
    with open(os.path.join(root, CONFIG_NAME), "w", encoding="utf-8", newline="\n") as handle:
        json.dump(data, handle, indent=2)
        handle.write("\n")


def pack_names(world, extension):
    """Sorted names of the packs of one build in a WORLD folder, by the build's extension."""
    names = [name for name in os.listdir(world) if name.lower().endswith(extension)]
    if extension == PSP_LEVEL_EXTENSION:
        for name in os.listdir(world):
            if name.lower().endswith(PSP_OTHER_EXTENSION):
                game = games.of_version(bigfile.read_version(os.path.join(world, name)))
                if game is not None and game.platform == "psp":
                    names.append(name)
    return sorted(names)


def _packs(folder, extension):
    folder = os.path.join(folder, LEVEL_FOLDER)
    if not os.path.isdir(folder):
        return []
    return [os.path.join(folder, name) for name in pack_names(folder, extension)]


def level_packs(config):
    """Sorted full paths of the PC level packs (WORLD/*.DPC) in the game folder."""
    return _packs(config.game_dir, LEVEL_EXTENSION) if config.game_dir else []


def psp_level_packs(config):
    """Sorted full paths of the PSP level packs (WORLD/*.DPP and *.DPS), or [] when no PSP folder is set."""
    return _packs(config.psp_dir, PSP_LEVEL_EXTENSION) if config.psp_dir else []
