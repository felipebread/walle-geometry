<div align="center">

<h1>WALL-E (PC, PSP) Level Viewer & extractor</h1>

<p><strong>Data extractor and viewer for the DPC and DPP file formats used by WALL-E on PC and PSP, respectively.</strong><sup><sub> (not tested on DPC/DPP files used by other Asobo games. Not compatible with RTC and Model files, for now...)</sub></sup></p>

<p>Current build: <code>Version 1.2</code></p>

<p>
<a href="#usage">Usage</a> &nbsp;&middot;&nbsp;
<a href="#features">Features</a> &nbsp;&middot;&nbsp;
<a href="#controls">Controls</a> &nbsp;&middot;&nbsp;
<a href="CHANGELOG.md">Changelog</a> &nbsp;&middot;&nbsp;
<a href="LICENSE">Available under public domain</a>
</p>

</div>

---

## Usage

**0.** Install Python 3.8 or newer from the [official website](https://www.python.org/downloads/) if you don't already have it. The extractor needs Python, which is not included with the viewer. On Windows, tick **Add Python to PATH** during Python setup. You will also need your own WALL-E PC or PSP game files.

**1.** Download the viewer setup from the [Releases page](https://github.com/felipebread/walle-geometry/releases) and run it. The installer is unsigned, so Windows SmartScreen may show a warning.

**2.** During setup, choose a folder you can write to without administrator privileges. The default is `%LOCALAPPDATA%\Programs\WALL-E Level Viewer`. The installer creates a Start menu shortcut and offers a desktop shortcut.

**3.** Open **WALL-E Level Viewer**. On first start, choose the game files you want to view:

- For PC levels, select **Choose the WORLD folder…** and pick the game's `WORLD` folder or the game folder containing it. On Steam, that is the inner `WALL E\WALL-E` folder, not the outer `WALL E`.
- For PSP levels, select **Add the PSP's folder…** and pick the disc root, `PSP_GAME/USRDIR`, or its `WORLD` folder.

You can select either version or both. Click **Extract levels** and wait for extraction to finish. Choose a level from the **Level** list; PSP levels have a `.PSP` suffix. If Python was not found, install it and restart the viewer.

The viewer reads your game files without changing them and stores the extracted level files locally in a `levelData` folder next to the program. Nothing is uploaded. To use a different location, select **Another folder for the level files…** before extracting. Use **Level files…** in the viewer to extract again or add another game folder. You can cancel extraction; levels already extracted remain available. No game files or extracted levels are included in the download.

## Features

- Extract PC `.DPC` and PSP `.DPP` levels into JSON files.
- Explore meshes, surfaces, textures, trigger boxes, collision, splines and markers for lights and effects. Toggle layers and adjust their opacity.
- Filter triggers by names, missions, cutscenes and other properties; click a box for its details.
- Measure distances, inspect coordinates and save camera bookmarks for each level.

### Display

Open **Display** in the side panel to adjust two settings. The viewer remembers both when you close it.

- **Interface size** scales the panel, legend and text from 50% to 200%. The 3D view stays at the same zoom.
- **Performance mode (half resolution)** draws the 3D view at half its usual width and height. Try it if moving around a level feels slow. The scene may look softer, but the controls and text stay sharp.

### Level details

The viewer shows a static representation of the level. Skinned objects appear in their rest pose and some surfaces are approximated; trigger and collision displays are aids for exploration, not guarantees of in-game behavior. Story scripts, when available alongside the game files, provide additional mission and cutscene information.

## Controls

| Action | Control |
| --- | --- |
| Rotate / pan / zoom | Left-drag / right-drag / mouse wheel |
| Fit the level in view | **Fit view** |
| Enter or leave fly mode | **F** (or **Esc** to leave) |
| Move in fly mode | **W/A/S/D**; **Q/E** down/up; move the mouse to look; use the wheel to change speed |
| Hide or show the interface | **Right Shift** |
| Enlarge or shrink the interface | **Ctrl+Plus** / **Ctrl+Minus** |
| Reset the interface to 100% | **Ctrl+0** |
| Measure between two points | **Ctrl+click** each point; **Esc** or **Clear** removes the measurement |
| Open the help | **F1**, or **Help** in the menu bar (**Alt** shows it)|
| Show the version and licences | **About** in the menu bar |

The fly-mode and hide-interface keys can be changed under **Keys**. Use the trigger legend to filter, show or hide entries, and focus on a zone. **Camera bookmarks** saves views for the current level.

While the help, a notice or the setup screen is open, **Tab** moves only between its own buttons and fields, and the focus returns where it was when it closes.

## Troubleshooting and uninstalling

- If a folder is refused, check that it is from the PC or PSP version and contains the game's level packs. The setup screen reports what it found.
- If mission or cutscene names are missing from PC levels, check that `GameTsc/Story` is present next to the `WORLD` folder, then extract again.
- If the level folder is not writable, choose another folder in the extraction screen. If the viewer reports that the level files were made by another version, extract them again.
- To uninstall, use Windows' installed apps list. The uninstaller asks whether to remove the default extracted levels and viewer settings; the default answer is **No**. A level folder you chose elsewhere is not deleted.

## License

[Public Domain](LICENSE)

All rights from the target files belong to their respective owners.

Chromium, Electron, NSIS and three.js are distributed under their own licenses, available under /licenses

### AI Disclaimer
<sup><sub>Reported Engagement with AI Level</sub></sup>

*REAL 4: AI models were an active collaborator in the making of this project,*
*generating a major portion of the core content, code and data processing.*

## Credits

[Yuki.kaco's PMW3 level viewer](https://github.com/asd9176506911298/Pac-Man-World-3-Level-Viewer): UI foundation
