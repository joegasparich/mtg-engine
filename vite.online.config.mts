import { defineConfig } from "vite";
import { aliases } from "./vite.aliases.mts";

export default defineConfig({
    resolve: { alias: aliases },
    publicDir: false,
    build: {
        ssr: "server/online/index.mts",
        outDir: "dist/server",
        emptyOutDir: true,
        target: "node22",
        // Card definitions look up registered ability part class names.
        rolldownOptions: { output: { keepNames: true, entryFileNames: "online.mjs" } },
    },
});
