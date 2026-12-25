/** What the desktop window may load. Everything the page asks for goes through the `asobo-viewer://`
 *  scheme and this one function: the viewer's own built files, and the level files of one folder.
 *  Nothing else on the computer or the network is reachable. No Electron here, so tests run it in Node. */
import path from "node:path";

export const SCHEME = "asobo-viewer";
export const APP_HOST = "app";
export const START_URL = `${SCHEME}://${APP_HOST}/index.html`;
const LEVEL_PREFIX = "/levelData/";
// One plain file name, no folders. Same rule as the extractor's level file names.
const LEVEL_FILE = /^[\w.\- ]+\.json$/;

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

/** Sent with every page and script: the page may use only its own scheme. */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'", "script-src 'self'", "style-src 'self'", "img-src 'self' data: blob:",
  "connect-src 'self'", "object-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
].join("; ");

/** The start address: the viewer page, with the level and trigger to show first in its hash. */
export function startUrl(level: string | null, trigger: string | null): string {
  const parts = [level && `level=${encodeURIComponent(level)}`, trigger && `trigger=${encodeURIComponent(trigger)}`].filter(Boolean);
  return parts.length ? `${START_URL}#${parts.join("&")}` : START_URL;
}

export interface Target {
  file: string;
  type: string;
}

function contentType(file: string): string {
  return CONTENT_TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream";
}

/** The file an `asobo-viewer://app/...` URL stands for, or null when the URL is anything else.
 *  `appDir` holds the built viewer; `levelDir` is the extractor's output folder, or null for none. */
export function resolveRequest(url: string, appDir: string, levelDir: string | null): Target | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== `${SCHEME}:` || parsed.host !== APP_HOST || parsed.username || parsed.password) return null;
  if (parsed.pathname === "/") return { file: path.join(appDir, "index.html"), type: contentType("index.html") };
  // Each segment is decoded on its own, so an encoded "/" or ".." cannot climb out of the folder.
  const segments: string[] = [];
  for (const raw of parsed.pathname.split("/").slice(1)) {
    let segment: string;
    try {
      segment = decodeURIComponent(raw);
    } catch {
      return null;
    }
    if (segment === "" || segment === "." || segment === ".." || /[\\/:\0]/.test(segment)) return null;
    segments.push(segment);
  }
  if (parsed.pathname.startsWith(LEVEL_PREFIX)) {
    if (segments.length !== 2 || levelDir === null || !LEVEL_FILE.test(segments[1])) return null;
    return { file: path.join(levelDir, segments[1]), type: contentType(segments[1]) };
  }
  if (segments.length === 0) return null;
  const file = path.join(appDir, ...segments);
  return { file, type: contentType(file) };
}

export interface Arguments {
  levels: string | null;  // --levels FOLDER
  settings: string | null; // --settings FILE, the viewer's own settings (a test keeps its own)
  firstRunCheck: string | null; // --first-run-check GAMEFOLDER, a test run of the first-run flow
  firstRunPsp: string | null;   // --first-run-psp FOLDER, the PSP's folder for that test run (optional)
  level: string | null;   // --level NAME, the level to show first
  trigger: string | null; // --trigger LABEL, a trigger zone of that level to go to (e.g. a cutscene name)
  selfCheck: string | null; // --self-check FILE.png
}

/** Read the viewer's own options from the process arguments; anything else (Electron's and
 *  Chromium's own switches, the app path) is ignored. Accepts `--name value` and `--name=value`. */
export function parseArguments(argv: readonly string[]): Arguments {
  const result: Arguments = { levels: null, settings: null, firstRunCheck: null, firstRunPsp: null, level: null, trigger: null, selfCheck: null };
  const names: Record<string, keyof Arguments> = {
    "--levels": "levels", "--level": "level", "--trigger": "trigger", "--self-check": "selfCheck",
    "--settings": "settings", "--first-run-check": "firstRunCheck", "--first-run-psp": "firstRunPsp",
  };
  for (let i = 0; i < argv.length; i++) {
    const [flag, inline] = argv[i].includes("=") ? [argv[i].slice(0, argv[i].indexOf("=")), argv[i].slice(argv[i].indexOf("=") + 1)] : [argv[i], null];
    const key = names[flag];
    if (!key) continue;
    const value = inline ?? argv[i + 1];
    if (value === undefined || (inline === null && value.startsWith("--"))) continue;
    result[key] = value;
    if (inline === null) i++;
  }
  return result;
}
