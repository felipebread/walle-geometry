/** Camera bookmarks: named views, kept per level. No DOM here, so it runs in tests; the page stores the
 *  result in its settings (browser storage of the viewer itself, never in the level folder). */

export interface Bookmark {
  name: string;
  position: [number, number, number];
  target: [number, number, number]; // the point the camera looks at (the orbit centre)
}

/** Bookmarks by level name. */
export type BookmarkBook = Record<string, Bookmark[]>;

export const MAX_BOOKMARKS = 50; // per level
const MAX_NAME = 60;

function isVector(value: unknown): value is [number, number, number] {
  return Array.isArray(value) && value.length === 3 && value.every((item) => typeof item === "number" && Number.isFinite(item));
}

/** The bookmarks found in saved settings, keeping only well-formed ones (settings can be edited by hand). */
export function readBook(saved: unknown): BookmarkBook {
  const book: BookmarkBook = {};
  if (typeof saved !== "object" || saved === null || Array.isArray(saved)) return book;
  for (const [level, list] of Object.entries(saved as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue;
    const kept = list.filter((item): item is Bookmark => typeof item === "object" && item !== null &&
      typeof (item as Bookmark).name === "string" && isVector((item as Bookmark).position) &&
      isVector((item as Bookmark).target)).slice(0, MAX_BOOKMARKS)
      .map((item) => ({ name: cleanName(item.name), position: [...item.position], target: [...item.target] } as Bookmark));
    if (kept.length) book[level] = kept;
  }
  return book;
}

export function cleanName(name: string): string {
  return name.replace(/\s+/g, " ").trim().slice(0, MAX_NAME);
}

/** A name for a new bookmark when none is typed: "View 1", "View 2", ... (the first number not in use). */
export function nextName(list: readonly Bookmark[]): string {
  const used = new Set(list.map((item) => item.name));
  for (let number = 1; ; number++) if (!used.has(`View ${number}`)) return `View ${number}`;
}

/** Add a bookmark to a level, or replace the one with the same name. Returns the new book and what happened. */
export function addBookmark(
  book: BookmarkBook, level: string,
  mark: { name: string; position: readonly number[]; target: readonly number[] },
): { book: BookmarkBook; result: "added" | "replaced" | "full"; name: string } {
  const list = book[level] ?? [];
  const name = cleanName(mark.name) || nextName(list);
  const entry = { name, position: [...mark.position], target: [...mark.target] } as Bookmark;
  const at = list.findIndex((item) => item.name === name);
  if (at >= 0) {
    return { book: { ...book, [level]: list.map((item, index) => (index === at ? entry : item)) }, result: "replaced", name };
  }
  if (list.length >= MAX_BOOKMARKS) return { book, result: "full", name };
  return { book: { ...book, [level]: [...list, entry] }, result: "added", name };
}

export function removeBookmark(book: BookmarkBook, level: string, index: number): BookmarkBook {
  const list = (book[level] ?? []).filter((_item, at) => at !== index);
  const next = { ...book };
  if (list.length) next[level] = list;
  else delete next[level];
  return next;
}
