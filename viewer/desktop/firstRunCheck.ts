/** `--first-run-check GAMEFOLDER`: the first-run flow without anyone at the keyboard. Start it with an empty level
 *  folder (`--levels`) and its own `--settings` file. It checks that
 *  the page shows the first-run prompt, gives the game folder in place of the folder dialog, presses the page's own
 *  Extract button, waits for every level, then opens CO_PLANT and saves a picture next to the settings file.
 *  Prints one JSON line and returns the exit status. */
import type { BrowserWindow } from "electron";
import fs from "node:fs";
import path from "node:path";
import type { GameFolder, JobState } from "./setup.ts";

interface Hooks {
  check: (folder: string) => Promise<GameFolder>;
  checkPsp?: () => Promise<GameFolder>; // with --first-run-psp: the PSP's folder too
  status: () => Record<string, unknown>;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function firstRunCheck(window: BrowserWindow, gameFolder: string, hooks: Hooks): Promise<number> {
  const page = window.webContents;
  const run = <T>(code: string) => page.executeJavaScript(code, true) as Promise<T>;
  if (page.isLoading()) await new Promise<void>((resolve) => page.once("did-finish-load", () => resolve()));
  const started = Date.now();
  let promptShown = false;
  for (let waited = 0; waited < 20000 && !promptShown; waited += 250) {
    await sleep(250);
    promptShown = await run<boolean>('!document.getElementById("setup").hidden');
  }
  const game = await hooks.check(gameFolder);
  const psp = hooks.checkPsp ? await hooks.checkPsp() : null;
  let job: JobState | null = null;
  let finalStatus = "";
  if (promptShown && game.ok && (!psp || psp.ok)) {
    // Wait for the page to see the folder (it asks every second), then press its button.
    for (let waited = 0; waited < 10000; waited += 250) {
      await sleep(250);
      if (await run<boolean>('!document.getElementById("setupExtract").disabled')) break;
    }
    await run<void>('document.getElementById("setupExtract").click()');
    for (let waited = 0; waited < 10 * 60 * 1000; waited += 500) {
      await sleep(500);
      job = hooks.status().job as JobState;
      if (job.result) break;
    }
    // The page loads the level list by itself when the run is over; then open CO_PLANT.
    for (let waited = 0; waited < 30000; waited += 250) {
      await sleep(250);
      if (await run<boolean>('[...document.getElementById("level").options].some(o => o.value === "CO_PLANT.WALLE")')) break;
    }
    await run<void>('(() => { const s = document.getElementById("level"); s.value = "CO_PLANT.WALLE"; s.dispatchEvent(new Event("change")); })()');
    for (let waited = 0; waited < 30000 && !/^Level: .*\(CO_PLANT\.WALLE\)/.test(finalStatus); waited += 250) {
      await sleep(250);
      finalStatus = String(await run<string>('document.getElementById("status").textContent'));
    }
  }
  await sleep(800);
  const picture = path.join(path.dirname(path.resolve(String(hooks.status().levelFolder))), "first-run-check.png");
  try {
    fs.writeFileSync(picture, (await page.capturePage()).toPNG());
  } catch {
    // the picture is a convenience; the result says what happened
  }
  const status = hooks.status();
  const result = {
    prompt_shown: promptShown,
    game,
    psp,
    job,
    levels_extracted: status.levels,
    level_folder: status.levelFolder,
    opened: finalStatus.split("\n")[0] ?? "",
    co_plant_drawn: /^Level: .*\(CO_PLANT\.WALLE\)/.test(finalStatus),
    setup_closed: await run<boolean>('document.getElementById("setup").hidden'),
    seconds: Math.round((Date.now() - started) / 1000),
    picture,
  };
  process.stdout.write(JSON.stringify(result) + "\n");
  return result.prompt_shown && game.ok && (!psp || psp.ok) && job?.result === "ok" && result.co_plant_drawn && result.setup_closed ? 0 : 1;
}
