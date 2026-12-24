"""The games whose level packs the extractor reads. Each has a module here with a `Game` class (base.py): the pack
versions it covers, how its objects are laid out, where its story scripts are and the titles of its levels.

To add a game, write its class and list it in GAMES.
"""
from .base import Game  # noqa: F401
from .ratatouille import Ratatouille
from .toystory3 import ToyStory3
from .up import Up
from .walle import WallE

GAMES = (Ratatouille, WallE, Up, ToyStory3)  # in the order of the level list
BY_NAME = {game.name: game for game in GAMES}
_BY_VERSION = {version: game(platform) for game in GAMES for platform, version in game.versions.items()}


def of_version(version):
    """The game, for its platform, that a pack's version text belongs to; None for a version no game here has."""
    return _BY_VERSION.get(version)


def order(game, pack):
    """The place of a pack in the level list: by game, then in the order of the game's titles."""
    return GAMES.index(type(game) if isinstance(game, Game) else game) * 1000 + game.order(pack)
