import fs from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import { levelDataFolder } from "./desktop/levelFolder.ts";

const repoRoot = path.resolve(import.meta.dirname, "..");

/** Serves the extracted level files at /levelData/ for `npm run dev` (browser preview while developing).
 *  They never enter the build; the desktop app reads them through desktop/files.ts. */
function levelData(): Plugin {
  const folder = levelDataFolder(repoRoot);
  return {
    name: "walle-level-data",
    configureServer(server) {
      server.middlewares.use("/levelData", (request, response, next) => {
        let name: string;
        try {
          name = decodeURIComponent((request.url ?? "/").split("?")[0]).replace(/^\/+/, "");
        } catch {
          return next(); // a malformed % escape: not one of our files
        }
        // One plain .json file name, no folders. Same rule as desktop/files.ts.
        if (!/^[\w.\- ]+\.json$/.test(name)) return next();
        const file = path.join(folder, name);
        if (!fs.existsSync(file)) return next();
        response.setHeader("Content-Type", "application/json");
        response.setHeader("Cache-Control", "no-store");
        fs.createReadStream(file).pipe(response);
      });
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [levelData()],
  server: { host: "127.0.0.1", port: 5173, strictPort: true },
  build: { outDir: "dist", emptyOutDir: true, chunkSizeWarningLimit: 1200 },
});
