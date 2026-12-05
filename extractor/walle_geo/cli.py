"""Command line of the extractor. The WALL-E Level Viewer runs it to extract the levels; it also runs on its own."""
import argparse
import importlib.util
import json
import os
import sys
import threading

from . import __version__, config, extract, gamefolder

def command_check(args, out):
    """Report whether the game folders can be extracted (every level pack of the version the decoders read, the
    story scripts beside them) and where the level files would go. Reads only."""
    cfg = _settings(args, out)
    if cfg is None:
        return 1
    status = 0
    for label, platform, folder in (("game folder", "pc", cfg.game_dir), ("PSP folder", "psp", cfg.psp_dir)):
        if not folder:
            continue
        found = gamefolder.inspect(folder, platform)
        print("%-15s%s%s" % (label, folder, " (from %s)" % cfg.source if platform == "pc" else ""), file=out)
        if found["ok"]:
            print("%-15s%d, all of the version this extractor reads" % ("level packs", found["packs"]), file=out)
            print("%-15s%s" % ("story scripts", "found" if found["story"] else
                               "not found: mission and cutscene names will be missing"), file=out)
        else:
            print("%-15s%s" % ("problem", found["message"]), file=out)
            status = 1
    print("%-15s%s" % ("output folder", cfg.output_dir), file=out)
    return status


def _settings(args, out):
    """The game and output folders: from local.config.json, or from --game (the PC game's WORLD folder or the
    game folder around it) and/or --psp (the PSP build's WORLD folder or the folder around it); then no settings file
    is read. --out sets the output folder."""
    try:
        if getattr(args, "game", None) or getattr(args, "psp", None):
            folders = {}
            for platform, picked in (("pc", getattr(args, "game", None)), ("psp", getattr(args, "psp", None))):
                if picked:
                    found = gamefolder.inspect(picked, platform)
                    if not found["ok"]:
                        raise config.ConfigError(found["message"])
                    folders[platform] = found["game_dir"]
            return config.make(folders.get("pc"), os.path.abspath(args.out) if getattr(args, "out", None) else None,
                               source="--game", psp_dir=folders.get("psp"))
        cfg = config.load()
        if getattr(args, "out", None):
            cfg = config.make(cfg.game_dir, os.path.abspath(args.out), source=cfg.source, psp_dir=cfg.psp_dir)
        return cfg
    except config.ConfigError as error:
        message = str(error)
        if isinstance(error, config.NoGameFolderError):
            message = ("No game folder is given. Name it with --game FOLDER (the game's WORLD folder, or the folder that "
                       "holds it) and/or --psp FOLDER (the PSP build's)." + config.settings_file_hint())
        if getattr(args, "progress", None) == "json":
            _emit(out, {"event": "error", "message": message})
        else:
            print(message, file=out)
        return None


def _emit(out, event):
    """One progress event as one line of JSON (ASCII only, so any console encoding carries it)."""
    print(json.dumps(event, ensure_ascii=True), file=out, flush=True)


def command_list(args, out):
    """Print the levels found in the game folder."""
    cfg = _settings(args, out)
    if cfg is None:
        return 1
    names = sorted(extract.available_levels(cfg))
    print("\n".join(names) if names else "No level packs were found in %s." % (cfg.game_dir or cfg.psp_dir), file=out)
    return 0 if names else 1


def command_extract(args, out):
    """Write one level file per level, plus manifest.json and coverage.json."""
    cfg = _settings(args, out)
    if cfg is None:
        return 1

    as_json = args.progress == "json"

    def on_event(kind, payload):
        if kind == "level_start" and as_json and payload[1] == 1:
            _emit(out, {"event": "start", "levels": payload[2], "output": cfg.output_dir,
                        "story": any(os.path.isdir(os.path.join(folder, extract.story.STORY_FOLDER))
                                     for folder in (cfg.game_dir, cfg.psp_dir) if folder)})
        elif kind == "level_done":
            result, position, total = payload
            if as_json:
                _emit(out, {"event": "level", "name": result.name, "index": position, "total": total,
                            "ok": result.ok, "error": extract.failure_text(result), "seconds": round(result.seconds, 2)})
            else:
                print(extract.result_line(result), file=out, flush=True)

    try:
        summary = extract.extract_levels(cfg, args.levels or None, on_event,
                                         cancel_watcher() if args.watch_stdin else None)
    except config.ConfigError as error:
        if as_json:
            _emit(out, {"event": "error", "message": str(error)})
        else:
            print(error, file=out)
        return 1
    if as_json:
        _emit(out, {"event": "done", "ok": summary.ok, "written": sum(1 for r in summary.results if r.ok),
                    "failed": [r.name for r in summary.failed], "cancelled": summary.cancelled,
                    "index_error": summary.index_error, "output": summary.output_dir})
    else:
        for line in extract.summary_lines(summary):
            print(line, file=out)
    return 0 if summary.ok else 1


def cancel_watcher(fd=0):
    """A function that says whether the program that started the extractor wants it to stop: it wrote `cancel`
    to the extractor's standard input, or it is gone (the input was closed). The viewer starts the extractor
    this way (`--watch-stdin`), so Cancel and closing the window stop the run between two levels, with the
    index files written, instead of ending it in the middle. The input is read with os.read on a daemon thread
    (a buffered read blocked at exit can hang the interpreter's shutdown)."""
    stop = threading.Event()

    def watch():
        seen = b""
        while True:
            try:
                chunk = os.read(fd, 256)
            except OSError:
                chunk = b""
            if not chunk:
                stop.set()
                return
            seen = (seen + chunk)[-32:]
            if b"cancel" in seen:
                stop.set()
                return

    threading.Thread(target=watch, daemon=True).start()
    return stop.is_set


def command_index(args, out):
    """Rebuild manifest.json and coverage.json from the level files in a folder."""
    try:
        ignored = extract.rebuild_indexes(os.path.abspath(args.out))
    except (config.ConfigError, OSError) as error:
        print(error, file=out)
        return 1
    print("The index files of %s were rebuilt." % os.path.abspath(args.out), file=out)
    if ignored:
        print("Left out, because they are not level files of this version: %s" % ", ".join(ignored), file=out)
    return 0


def command_inspect(args, out):
    """Say, as JSON, whether a folder is a usable WORLD folder (or a game folder holding one). Reads only."""
    found = gamefolder.inspect(args.game, args.platform)
    _emit(out, found)
    return 0 if found["ok"] else 1


def command_view(args, out):
    """Open the desktop viewer on the extracted levels."""
    from . import launch

    cfg = _settings(args, out)
    if cfg is None:
        return 1
    if not os.path.isfile(os.path.join(cfg.output_dir, extract.MANIFEST_NAME)):
        print("No extracted levels in %s yet. Run `extract` first." % cfg.output_dir, file=out)
        return 1
    try:
        launch.start_viewer(cfg.output_dir, args.level.upper() if args.level else None, launch.configured_viewer_app())
    except launch.ViewerNotBuilt as error:
        print(error, file=out)
        return 1
    except OSError as error:
        print("The viewer could not be started: %s" % (error.strerror or error), file=out)
        return 1
    print("Viewer opened on %s" % cfg.output_dir, file=out)
    return 0


def command_gui(_args, out):
    """Open the extractor window."""
    try:
        from . import gui
    except ImportError as error:  # Python built without Tk
        print("The GUI needs Tkinter, which this Python does not have (%s). Use the commands instead." % error,
              file=out)
        return 1
    return gui.main()


def _has_module(name):
    """True when this copy of the extractor has the module (the public release leaves gui and launch out)."""
    return importlib.util.find_spec("%s.%s" % (__package__, name)) is not None


def _game_options(parser):
    parser.add_argument("--game", metavar="FOLDER",
                        help="the PC game's WORLD folder (or the game folder that holds it)")
    parser.add_argument("--psp", metavar="FOLDER",
                        help="the PSP build's WORLD folder (or the folder around it): its levels as NAME.PSP")


def main(argv=None, out=None):
    out = out or sys.stdout
    parser = argparse.ArgumentParser(prog="extractor/main.py", description=__doc__)
    parser.add_argument("--version", action="version", version=__version__)
    commands = parser.add_subparsers(dest="command", required=True)
    check_parser = commands.add_parser("check", help="check the game folders and say where the level files would go")
    _game_options(check_parser)
    check_parser.add_argument("--out", metavar="FOLDER", help="output folder instead of the default one")
    check_parser.set_defaults(run=command_check)
    list_parser = commands.add_parser("list", help="list the levels in the game folders")
    _game_options(list_parser)
    list_parser.set_defaults(run=command_list)
    extract_parser = commands.add_parser("extract", help="write level files (all levels when none are named)")
    extract_parser.add_argument("levels", nargs="*", metavar="LEVEL", help="level names, e.g. CO_PLANT")
    extract_parser.add_argument("--out", metavar="FOLDER", help="output folder instead of the default one")
    _game_options(extract_parser)
    extract_parser.add_argument("--progress", choices=("text", "json"), default="text",
                                help="json: one line of JSON per event, for the viewer")
    extract_parser.add_argument("--watch-stdin", action="store_true",
                                help="stop after the level in progress when `cancel` arrives on standard input, "
                                     "or standard input is closed (the viewer's Cancel button and closing its window)")
    extract_parser.set_defaults(run=command_extract)
    index_parser = commands.add_parser("index", help="rebuild manifest.json and coverage.json of a folder of level files")
    index_parser.add_argument("--out", metavar="FOLDER", required=True)
    index_parser.set_defaults(run=command_index)
    inspect_parser = commands.add_parser("inspect", help="check a WORLD folder (or game folder) and print JSON")
    inspect_parser.add_argument("--game", metavar="FOLDER", required=True)
    inspect_parser.add_argument("--platform", choices=("pc", "psp"), default="pc", help="which build to look for")
    inspect_parser.set_defaults(run=command_inspect)
    # The installed viewer's extractor has neither the GUI nor the developer launcher; their commands are offered
    # only where the modules are.
    if _has_module("launch"):
        view_parser = commands.add_parser("view", help="open the desktop viewer on the extracted levels")
        view_parser.add_argument("--level", metavar="LEVEL", help="level to show first, e.g. CO_PLANT")
        view_parser.add_argument("--out", metavar="FOLDER", help="levels from this folder instead of the configured one")
        view_parser.set_defaults(run=command_view)
    if _has_module("gui"):
        commands.add_parser("gui", help="open the extractor window").set_defaults(run=command_gui)
    args = parser.parse_args(argv)
    return args.run(args, out)
