# Changelog

[Skip development builds](#release-1-0)

## indev-milestone-0:

- Development build (indev). Wasn't publicly released.
- Set up the development repository.

## indev-milestone-1:

- Development build (indev). Wasn't publicly released.
- First extractor: reads a level pack (`.DPC`), rebuilds its node hierarchy and writes each level to its own JSON level file.
- Added mesh (`Mesh_Z`) geometry and object placements.
- Added a coverage report listing what isn't drawn yet.
- Added the `extract` command and a GUI front end over the same core.
- All 37 PC level packs extract from both the command line and the GUI, with identical results.

## indev-milestone-2:

- Development build (indev). Wasn't publicly released.
- First viewer (TypeScript, three.js): level list, stats line, geometry toggle and opacity, colour modes, rotate, pan and zoom, and loading a local file or folder.
- Corrected the byte order of normals and tangents; level coordinates are right-handed with Y up.

## indev-milestone-2b:

- Development build (indev). Wasn't publicly released.
- The viewer became a local desktop app (Electron) instead of a browser page. No web server is involved anymore.
- Added the `view` command and the GUI's "Open viewer" button.
- First packaged Windows build.

## indev-milestone-3:

- Development build (indev). Wasn't publicly released.
- Added trigger zones (`CollisionVol_Z`): all 1,618 trigger volumes are drawn as boxes.
- Each zone shows its mission, cutscene, required or optional, and whether its cutscene can be skipped (`NOSKIP`).
- Added a grouped legend with a filter and focus buttons; click a zone for its details.
- Added level titles.

## indev-milestone-4:

- Development build (indev). Wasn't publicly released.
- Added the remaining visible geometry: LODs (`Lod_Z`), skinned meshes in their rest pose (`Skin_Z`), patch surfaces (`Surface_Z`, mostly ground) and splines (`Spline_Z`).
- Added markers for lights, fog and effects, with a toggle for each kind.
- Curved surfaces are now cut finely enough to follow the game's own curves (adaptive tessellation).

## indev-milestone-5:

- Development build (indev). Wasn't publicly released.
- Added the collision layer, with its own toggle and opacity: mesh collision triangles, surface collision, and collision spheres and boxes.
- Collision is grouped by what it stops (characters, camera).
- Present in all 37 levels.
- Surfaces with an unknown material are hidden by default.

## indev-milestone-6:

- Development build (indev). Wasn't publicly released.
- Delivered in parts of increasing difficulty.
- **Part (a):** fly camera (F toggles it; WASD to move, Q/E down and up, mouse to look around, wheel for speed), defaulting to 850 units per second.
- **Part (a):** a key that hides the whole interface (Right Shift by default). Both keys can be changed in the panel, and both show a notice the first time they're used.
- **Part (b):** coordinate readout (cursor, node and camera), Ctrl+click distance measuring (distance, along the ground, height and slope), and camera bookmarks per level.
- **Part (c):** dropped.
- **Part (d):** textures. A "Textures" colour mode draws each material's texture on meshes and surfaces, with transparency, alpha test and additive blending.
- **Part (d):** the sky is hidden by default behind "Show sky".
- **Part (e):** first-run flow. The viewer asks for the game's `WORLD` folder and extracts the levels by itself, with no separate extractor step. Cancelling, or closing the window, stops the extraction cleanly.
- **Part (f):** PSP levels and textures. The viewer reads the PSP build's packs (`.DPP`) and lists them as `NAME.PSP` beside the PC levels. The PSP folder can be added on the first-run screen.
- The app window's title shows the version.
- Each part was checked in the packaged viewer before it was merged.

<a id="release-1-0"></a>

## 1.0:

- Version 1.0
- First public release. (nope)
- Includes the viewer and the extractor, which is now command line only (the extractor's GUI was removed).
- Released into the public domain under the Unlicense. The licences of Electron, Chromium, three.js and NSIS are in `licenses/`.

## 1.0-hotfix1:

- First public release. (for real now)
- Fixes from a review of 1.0. The program still shows version 1.0.
- The extractor only replaces files it wrote itself. A folder whose files of the same names are someone else's is refused before anything is written.
- A level that fails to extract is no longer listed with its file from an earlier run. That file is kept as `NAME.json.previous`.
- A picked level folder that already holds other files gets a `levelData` folder inside it for the levels.
- The viewer never writes into a game folder, not even a test file.
- The installer's folder check can no longer delete one of your files.
- Closing the viewer during an extraction waits until the level list is written.
- A saved PC game folder that no longer exists can be removed, so the PSP levels can be extracted alone.
- The extractor run by hand writes to `levelData` beside the program by default, where the viewer reads. Its `check` and `list` commands take `--game` and `--psp`.
- PSP cut-out textures keep their transparent pixels.
- Show all and Hide all in the trigger legend change only the entries the filter shows.
- Measuring passes through collision kinds that are hidden.
- Source comments no longer refer to the game's code or to unpublished documents. In this repository, `npm test` says that the tests are not included instead of passing with nothing run.

## 1.1:

- Added a menu bar, hidden until you press Alt, as in a browser.
- **Help** > **How to use the viewer** (or F1) opens a help panel inside the viewer: how to extract and open levels, the features, the controls with your own keys, and troubleshooting. It works offline. Escape or F1 closes it.
- **About** shows the version, the licences and the Electron and Chromium versions.
- Alt, F10 and F1 can no longer be chosen as the fly or hide key. A saved key on one of them goes back to its default.
- In fly mode, Alt and F10 don't open the menu bar, so they no longer end fly mode.
- A first-time notice that comes up in fly mode (such as the one for hiding the interface) now ends fly mode first, so its buttons can be clicked.
- The installer adds NSIS's licence to the program's `licenses` folder.
- The help panel, the first-time notices and the setup screen keep the keyboard focus: Tab stays inside them, the viewer behind them can't be used while they are open, and the focus returns where it was when they close.

## 1.2:

- Added **Display** settings. Choose one of nine interface sizes from 50% to 200% or use **Ctrl+Plus**, **Ctrl+Minus** and **Ctrl+0** to enlarge, shrink or reset the interface.
- Added **Performance mode (half resolution)** to reduce the number of pixels drawn in the 3D view while keeping the interface sharp. The viewer remembers both Display settings.
- Reduced the number of draw calls for collision outlines and transparent surfaces to make camera movement smoother.
- The coordinate readout now shows the node ID when you point at a collision outline.
- The 3D view now adjusts its resolution when you move the window between monitors with different display scaling.

## Work in Progress:

- Added experimental support for the levels from Ratatouille (PC), Up (PC and PSP) and Toy Story 3 (PSP), with their titles, missions and cutscenes.
- Renamed to **Asobo Pixar Level Viewer** to accommodate for the scope shift: Ratatouille (final version) is Asobo Studio's first game to not use LOGIC BigFiles, while Toy Story 3 is their last game to be released for the PSP or low-end computers. Previous WALL-E Level Viewer installations are not affected, while level files extracted with version 1.2 still open.
- Materials that glow are drawn that way, in WALL-E too: the screens on the Axiom, for example, were black.
- Fixed the textures of characters and other skinned objects, in WALL-E too. Parts that were grey now have their texture. Extract the levels again to see it.
- The level list is grouped by game and in the games' own order. Level titles have been corrected to exactly reflect the in-game titles, e.g. "Trash Sweet Trash" is now "TRUCK SWEET TRUCK". Added the titles that were missing.
