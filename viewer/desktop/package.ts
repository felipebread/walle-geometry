/** `npm run package`: makes the Windows program in out/ from the built viewer (dist/) and the
 *  compiled desktop shell (desktop-dist/), and puts the Python extractor beside it in resources/extractor,
 *  so the program can extract the levels by itself on first run.
 *  The program is the release's content: the extractor's command line (without the GUI and the developer
 *  launcher of a source checkout), the project's licence (LICENSE, the Unlicense) as LICENSE.txt, and the
 *  licences of Electron, Chromium and three.js in licenses/. Nothing else of this repository goes in. */
import { packager } from "@electron/packager";
import fs from "node:fs";
import path from "node:path";

const keep = /^\/(dist|desktop-dist)(\/|$)|^\/package\.json$/;
/** Extractor modules that stay in the repository: the Tkinter GUI and the launcher that starts the viewer from a
 *  source checkout. The released extractor is the command line the viewer runs. */
export const LEFT_OUT = new Set(["gui.py", "launch.py"]);
const paths = await packager({
  dir: ".",
  name: "Asobo Pixar Level Viewer",
  executableName: "Asobo Pixar Level Viewer",
  platform: "win32",
  arch: "x64",
  out: "out",
  overwrite: true,
  prune: false, // three.js is bundled into dist/, so the program needs no node_modules
  asar: true,
  icon: path.resolve("..", "release", "icon.ico"), // the .exe's icon; Windows shows it on the window and taskbar too
  ignore: (file: string) => file !== "" && !keep.test(file),
  appCopyright: "Public domain (the Unlicense); contains no game data",
  win32metadata: { CompanyName: "felipebread", FileDescription: "Asobo Pixar Level Viewer", ProductName: "Asobo Pixar Level Viewer" },
});

/** The extractor's source only: Python files, no caches, no settings. */
function copyExtractor(from: string, to: string): number {
  let copied = 0;
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    if (entry.name === "__pycache__" || LEFT_OUT.has(entry.name)) continue;
    const source = path.join(from, entry.name);
    if (entry.isDirectory()) copied += copyExtractor(source, path.join(to, entry.name));
    else if (entry.name.endsWith(".py")) {
      fs.copyFileSync(source, path.join(to, entry.name));
      copied++;
    }
  }
  return copied;
}

for (const program of paths) {
  const target = path.join(program, "resources", "extractor");
  fs.rmSync(target, { recursive: true, force: true });
  const copied = copyExtractor(path.resolve("..", "extractor"), target);
  console.log(`Extractor: ${copied} files in ${target}`);
  // Licences: the project's own at the top, the third parties' in licenses/ (Electron writes its own
  // LICENSE and Chromium's notices at the top; they move so that LICENSE.txt there is this program's).
  const licenses = path.join(program, "licenses");
  fs.mkdirSync(licenses, { recursive: true });
  fs.renameSync(path.join(program, "LICENSE"), path.join(licenses, "electron-LICENSE.txt"));
  fs.renameSync(path.join(program, "LICENSES.chromium.html"), path.join(licenses, "chromium-LICENSES.html"));
  fs.copyFileSync(path.resolve("node_modules", "three", "LICENSE"), path.join(licenses, "three.js-LICENSE.txt"));
  fs.copyFileSync(path.resolve("..", "LICENSE"), path.join(program, "LICENSE.txt"));
}
console.log(`Packaged: ${paths.join(", ")}`);
