/** `npm run installer`: makes the Windows installer from the packaged program (`npm run package` runs first).
 *
 *  1. Where this copy of the source has the release check (tools/check_release.py; the public source does not),
 *     checks the program folder against the release list and stops if it does not match, so the installer can only
 *     ever carry a checked build. Elsewhere this step is skipped, and says so.
 *  2. Writes the installer's file lists (desktop/installerFiles.ts) to out/installer/.
 *  3. Runs NSIS's makensis on installer/installer.nsi. NSIS 3 must be installed: makensis on the PATH, in
 *     "Program Files (x86)\NSIS" or "Program Files\NSIS", or named by the MAKENSIS environment variable.
 *
 *  The result is out/Asobo Pixar Level Viewer <version> Setup.exe. */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fourPartVersion, installerLists } from "./installerFiles.ts";
import { findPython } from "./setup.ts";
import { APP_NAME, VIEWER_VERSION } from "./version.ts";

const viewerDir = path.resolve(import.meta.dirname, "..");
const programDir = path.join(viewerDir, "out", `${APP_NAME}-win32-x64`);
const workDir = path.join(viewerDir, "out", "installer");
const outFile = path.join(viewerDir, "out", `${APP_NAME} ${VIEWER_VERSION} Setup.exe`);

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function filesUnder(folder: string, prefix = ""): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...filesUnder(path.join(folder, entry.name), relative));
    else if (entry.isFile()) out.push(relative);
    else fail(`not a plain file or folder in the program: ${relative}`);
  }
  return out;
}

function findMakensis(): string {
  const named = process.env.MAKENSIS;
  if (named) {
    if (!fs.existsSync(named)) fail(`MAKENSIS names ${named}, which does not exist.`);
    return named;
  }
  const onPath = spawnSync("makensis", ["/VERSION"], { encoding: "utf8", windowsHide: true });
  if (!onPath.error && onPath.status === 0) return "makensis";
  for (const base of [process.env["ProgramFiles(x86)"], process.env.ProgramFiles]) {
    if (!base) continue;
    const candidate = path.join(base, "NSIS", "makensis.exe");
    if (fs.existsSync(candidate)) return candidate;
  }
  return fail("NSIS was not found. Install NSIS 3 (nsis.sourceforge.io), or set MAKENSIS to its makensis.exe.");
}

if (!fs.existsSync(programDir)) fail(`No program at ${programDir}; run \`npm run package\` first.`);

// 1. The release check, where this copy of the source has it.
const checkScript = path.join(viewerDir, "..", "tools", "check_release.py");
if (fs.existsSync(checkScript)) {
  const python = findPython();
  if (!python.ok) fail(python.message ?? "Python was not found.");
  const check = spawnSync(python.command[0], [...python.command.slice(1), "-I", checkScript, programDir],
    { stdio: "inherit", windowsHide: true });
  if (check.status !== 0) fail("The program does not match the release list (above); no installer was made.");
} else {
  console.log("Release check skipped: this copy of the source has no tools/check_release.py.");
}

// 2. The file lists.
const programFiles = filesUnder(programDir);
const lists = installerLists(programFiles, programDir);
const programKb = Math.ceil(programFiles.reduce((sum, file) => sum + fs.statSync(path.join(programDir, file)).size, 0) / 1024);
fs.rmSync(workDir, { recursive: true, force: true });
fs.mkdirSync(workDir, { recursive: true });
const bom = "﻿"; // NSIS reads an included file as UTF-8 when it starts with a byte order mark
fs.writeFileSync(path.join(workDir, "install-files.nsh"), bom + lists.install.join("\r\n") + "\r\n", "utf8");
fs.writeFileSync(path.join(workDir, "uninstall-files.nsh"), bom + lists.uninstall.join("\r\n") + "\r\n", "utf8");
console.log(`Installer lists: ${lists.install.filter((line) => line.startsWith("File ")).length} files`);

// 3. makensis.
fs.rmSync(outFile, { force: true });
const makensis = findMakensis();
const build = spawnSync(makensis, [
  "/V2", "/INPUTCHARSET", "UTF8",
  `/DAPP_NAME=${APP_NAME}`,
  `/DVERSION=${VIEWER_VERSION}`,
  `/DVERSION4=${fourPartVersion(VIEWER_VERSION)}`,
  `/DPROGRAM_DIR=${programDir}`,
  `/DPROGRAM_KB=${programKb}`,
  `/DLISTS_DIR=${workDir}`,
  `/DOUT_FILE=${outFile}`,
  `/DICON=${path.join(viewerDir, "..", "release", "icon.ico")}`,
  path.join(viewerDir, "installer", "installer.nsi"),
], { stdio: "inherit", windowsHide: true });
if (build.error) fail(`makensis could not be started: ${build.error.message}`);
if (build.status !== 0 || !fs.existsSync(outFile)) fail("makensis failed (above); no installer was made.");
console.log(`Installer: ${outFile} (${(fs.statSync(outFile).size / 1048576).toFixed(1)} MB)`);
