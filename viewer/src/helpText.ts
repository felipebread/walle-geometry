/** The Help panel's text: how to use the viewer, inside the program so it is there offline. No DOM here, so it
 *  runs in tests; main.ts draws it. The keys shown are the ones the person chose, not the defaults.
 *
 *  This is the program's own copy of the public guide (its Usage, Features, Controls and Troubleshooting parts,
 *  without installing the program): a change to either is checked against the other by hand. No links and
 *  no addresses: Help needs nothing from the network. */
import { keyName } from "./flyCamera.ts";

/** The event that opens the panel; the menu bar's Help entry sends it (the same name as in desktop/menu.ts). */
export const HELP_EVENT = "viewer-help";

export type HelpBlock =
  | { kind: "paragraph"; text: string }
  | { kind: "list"; items: string[] }
  | { kind: "table"; head: [string, string]; rows: [string, string][] };

export interface HelpSection {
  title: string;
  blocks: HelpBlock[];
}

/** Text with **bold** (labels of buttons and keys) and `code` (folder and file names), split into its pieces. */
export interface InlinePart {
  text: string;
  style: "plain" | "bold" | "code";
}

export function inlineParts(text: string): InlinePart[] {
  const parts: InlinePart[] = [];
  const pattern = /\*\*(.+?)\*\*|`([^`]+)`/g;
  let at = 0;
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    if (match.index > at) parts.push({ text: text.slice(at, match.index), style: "plain" });
    parts.push(match[1] !== undefined ? { text: match[1], style: "bold" } : { text: match[2], style: "code" });
    at = match.index + match[0].length;
  }
  if (at < text.length) parts.push({ text: text.slice(at), style: "plain" });
  return parts;
}

/** The whole Help text, with the fly and hide-interface keys as chosen (KeyboardEvent.code values). */
export function helpSections(keys: { fly: string; hide: string }): HelpSection[] {
  const fly = keyName(keys.fly);
  const hide = keyName(keys.hide);
  return [
    {
      title: "Usage",
      blocks: [
        { kind: "paragraph", text: "On first start, or later with **Level files…**, choose the game files you want to view:" },
        {
          kind: "list", items: [
            "For PC levels, select **Choose the WORLD folder…** and pick the game's `WORLD` folder or the game folder " +
              "containing it. On Steam, that is the inner `WALL E\\WALL-E` folder, not the outer `WALL E`.",
            "For PSP levels, select **Add the PSP's folder…** and pick the disc root, `PSP_GAME/USRDIR`, or its `WORLD` folder.",
          ],
        },
        {
          kind: "paragraph",
          text: "You can select either version or both. Click **Extract levels** and wait for extraction to finish. Choose a " +
            "level from the **Level** list; PSP levels have a `.PSP` suffix. The extractor needs Python 3.8 or newer: if " +
            "Python was not found, install it and restart the viewer.",
        },
        {
          kind: "paragraph",
          text: "The viewer reads your game files without changing them and stores the extracted level files locally in a " +
            "`levelData` folder next to the program. Nothing is uploaded. To use a different location, select **Another " +
            "folder for the level files…** before extracting. Use **Level files…** in the viewer to extract again or add " +
            "another game folder. You can cancel extraction; levels already extracted remain available.",
        },
      ],
    },
    {
      title: "Features",
      blocks: [
        {
          kind: "list", items: [
            "Extract PC `.DPC` and PSP `.DPP` levels into JSON files.",
            "Explore meshes, surfaces, textures, trigger boxes, collision, splines and markers for lights and effects. " +
              "Toggle layers and adjust their opacity.",
            "Filter triggers by names, missions, cutscenes and other properties; click a box for its details.",
            "Measure distances, inspect coordinates and save camera bookmarks for each level.",
            "Make the interface larger or smaller (50 to 200 %), and draw the 3D view at half resolution on a slow graphics card.",
          ],
        },
        {
          kind: "paragraph",
          text: "The viewer shows a static representation of the level. Skinned objects appear in their rest pose and some " +
            "surfaces are approximated; trigger and collision displays are aids for exploration, not guarantees of in-game " +
            "behavior. Story scripts, when available alongside the game files, provide additional mission and cutscene information.",
        },
      ],
    },
    {
      title: "Controls",
      blocks: [
        {
          kind: "table", head: ["Action", "Control"], rows: [
            ["Rotate / pan / zoom", "Left-drag / right-drag / mouse wheel"],
            ["Fit the level in view", "**Fit view**"],
            ["Enter or leave fly mode", `**${fly}** (or **Esc** to leave)`],
            ["Move in fly mode", "**W/A/S/D**; **Q/E** down/up; move the mouse to look; use the wheel to change speed"],
            ["Hide or show the interface", `**${hide}**`],
            ["Measure between two points", "**Ctrl+click** each point; **Esc** or **Clear** removes the measurement"],
            ["Change the interface size", "**Ctrl+Plus** and **Ctrl+Minus**; **Ctrl+0** returns to 100 %"],
            ["Open this help", "**F1**, or **Help** in the menu bar; **Esc** closes it"],
            ["Show or hide the menu bar", "**Alt** or **F10** (not in fly mode)"],
          ],
        },
        {
          kind: "paragraph",
          text: "The fly-mode and hide-interface keys can be changed under **Keys**. Under **Display**, **Interface size** " +
            "sets the size of the panel, legend and text, and **Performance mode** draws the 3D view at half the width and " +
            "height, which helps a slow graphics card; the text and panel stay sharp. Use the trigger legend to filter, show " +
            "or hide entries, and focus on a zone. **Camera bookmarks** saves views for the current level.",
        },
      ],
    },
    {
      title: "Troubleshooting and uninstalling",
      blocks: [
        {
          kind: "list", items: [
            "If a folder is refused, check that it is from the PC or PSP version and contains the game's level packs. The " +
              "setup screen reports what it found.",
            "If mission or cutscene names are missing from PC levels, check that `GameTsc/Story` is present next to the " +
              "`WORLD` folder, then extract again.",
            "If the level folder is not writable, choose another folder in the extraction screen. If the viewer reports that " +
              "the level files were made by another version, extract them again.",
            "To uninstall, use Windows' installed apps list. The uninstaller asks whether to remove the default extracted " +
              "levels and viewer settings; the default answer is **No**. A level folder you chose elsewhere is not deleted.",
          ],
        },
      ],
    },
  ];
}

/** All of the Help text without its markup, for tests and searches. */
export function helpPlainText(sections: HelpSection[]): string {
  const plain = (text: string) => inlineParts(text).map((part) => part.text).join("");
  const lines: string[] = [];
  for (const section of sections) {
    lines.push(section.title);
    for (const block of section.blocks) {
      if (block.kind === "paragraph") lines.push(plain(block.text));
      else if (block.kind === "list") lines.push(...block.items.map(plain));
      else lines.push(block.head.join(" | "), ...block.rows.map((row) => row.map(plain).join(" | ")));
    }
  }
  return lines.join("\n");
}
