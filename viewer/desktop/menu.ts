/** The window's menu bar: hidden until Alt or F10 shows it, as in a browser (`autoHideMenuBar` on the window).
 *
 *  "Help" opens the page's Help panel, "About" the About box. A build run from source also has "Development"
 *  (reload, developer tools); the released program never does. No Electron here, so the tests run it in Node:
 *  main.ts turns the template into the real menu, and `--self-check` compares that menu with `expectedMenu`. */

/** One entry of a menu, in the shape Electron's `Menu.buildFromTemplate` takes. */
export interface MenuEntry {
  label?: string;
  role?: "reload" | "forceReload" | "toggleDevTools";
  accelerator?: string;
  registerAccelerator?: boolean;
  click?: () => void;
}

export interface TopMenu {
  label: string;
  submenu: MenuEntry[];
}

export interface MenuActions {
  help: () => void;
  about: () => void;
}

/** The event the page listens for to open its Help panel (the same name as in src/helpText.ts). */
export const HELP_EVENT = "viewer-help";

/** What the main process runs in the page to open Help: one fixed line, never text built from data. The page
 *  gets no preload and no message channel for this. */
export const HELP_SCRIPT = `window.dispatchEvent(new Event(${JSON.stringify(HELP_EVENT)}))`;

/** The menu bar. `&` marks the letter that opens an entry with Alt (Alt+H, Alt+A). F1 is shown next to the Help
 *  entry but not taken by the menu, so the key reaches the page, which opens Help itself (also with the bar hidden). */
export function menuTemplate(packaged: boolean, actions: MenuActions): TopMenu[] {
  const menus: TopMenu[] = [
    {
      label: "&Help",
      submenu: [{ label: "&How to use the viewer", accelerator: "F1", registerAccelerator: false, click: actions.help }],
    },
    {
      label: "&About",
      submenu: [{ label: "&About Asobo Pixar Level Viewer", click: actions.about }],
    },
  ];
  if (!packaged) {
    menus.push({
      label: "&Development",
      submenu: [{ role: "reload" }, { role: "forceReload" }, { role: "toggleDevTools" }],
    });
  }
  return menus;
}

/** A menu as `--self-check` reads it back: the top labels, and each entry's label and role. */
export interface MenuSummary {
  label: string;
  items: { label: string; role: string | null }[];
}

/** What the real menu must look like: the template without its actions. */
export function expectedMenu(packaged: boolean): MenuSummary[] {
  const none = () => {};
  return menuTemplate(packaged, { help: none, about: none }).map((menu) => ({
    label: menu.label,
    items: menu.submenu.map((entry) => ({ label: entry.label ?? "", role: entry.role ?? null })),
  }));
}

/** Differences between the menu read back from Electron and the expected one; none when they agree. Entries with
 *  a role are compared by role (Electron gives them their own label), the others by label. Roles are compared
 *  without case, since Electron may report them in lower case. */
export function menuProblems(actual: MenuSummary[], expected: MenuSummary[]): string[] {
  const problems: string[] = [];
  const names = (menus: MenuSummary[]) => menus.map((menu) => menu.label).join(", ");
  if (actual.length !== expected.length || actual.some((menu, i) => menu.label !== expected[i].label)) {
    return [`menus are [${names(actual)}], expected [${names(expected)}]`];
  }
  actual.forEach((menu, i) => {
    const want = expected[i].items;
    if (menu.items.length !== want.length) {
      problems.push(`${menu.label}: ${menu.items.length} entries, expected ${want.length}`);
      return;
    }
    menu.items.forEach((item, j) => {
      const expectedItem = want[j];
      const ok = expectedItem.role
        ? (item.role ?? "").toLowerCase() === expectedItem.role.toLowerCase()
        : !item.role && item.label === expectedItem.label;
      if (!ok) problems.push(`${menu.label}: entry ${j + 1} is ${JSON.stringify(item)}, expected ${JSON.stringify(expectedItem)}`);
    });
  });
  return problems;
}

/** The About box's text under the name and version. */
export function aboutDetail(versions: { electron?: string; chrome?: string }): string {
  return [
    "Level viewer for Ratatouille, WALL-E, Up and Toy Story 3 (PC, PSP).",
    "Unofficial: not made by or affiliated with Asobo Studio, Disney or Pixar.",
    "",
    "Public domain (the Unlicense). Electron, Chromium, NSIS and three.js are under their own licences, in the licenses folder.",
    "",
    "All rights from the target files belong to their respective owners.",
    "",
    `Electron ${versions.electron ?? "unknown"} · Chromium ${versions.chrome ?? "unknown"}`,
  ].join("\n");
}
