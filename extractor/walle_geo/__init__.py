"""Level extractor for the Asobo Studio Pixar games: Ratatouille (PC), WALL-E (PC, PSP), Up (PC, PSP) and Toy Story 3
(PSP). Reads a game's level packs, writes one JSON file per level.

Standard library only.
"""

__version__ = "1.0"

# Every level file starts with this key, holding the schema version. The viewer reads it to
# refuse files it does not understand, and the extractor to recognise its own files in a folder;
# it keeps the name of the first release, so that level files extracted with it still open;
# it also lets a repository's checks keep extracted levels out of git.
LEVEL_MARKER_KEY = "walle_geo_level"
LEVEL_SCHEMA_VERSION = 8  # 8: textures and texture coordinates; 7: collision layer; 6: surfaces cut to a 0.25-unit tolerance; 5: LODs, skins, surfaces, splines, markers; 4: movie keys, effects, marker positions; 3: triggers and titles; 2: normals in the right order
