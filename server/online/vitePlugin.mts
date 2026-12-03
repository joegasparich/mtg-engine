import { mkdirSync,mkdtempSync,rmSync } from "node:fs";
import { join,resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { build,loadEnv,type Plugin,type PreviewServer,type ViteDevServer } from "vite";

export function onlineTablePlugin(): Plugin {
    async function mount(server: ViteDevServer | PreviewServer) {
        const { config,httpServer } = server;
        if (!httpServer) return;
        const cache = resolve(config.root, ".vite", "online");
        mkdirSync(cache, { recursive: true });
        const bundle = mkdtempSync(join(cache, "server-"));
        const removeBundle = () => rmSync(bundle, { recursive: true, force: true });
        try {
            // Vite resolves browser modules. Node's workers need their own bundled entry.
            await build({ root: config.root, configFile: resolve(config.root, "vite.online.config.mts"),
                logLevel: "warn", build: { outDir: bundle } });
            const worker = pathToFileURL(join(bundle, "online.mjs"));
            const { createOnlineApi,modelBroker,onlineRequestLimit }: typeof import("./index.mjs") = await import(worker.href);
            const env = loadEnv(config.mode, config.envDir || config.root, ["OPENAI_API_KEY", "MTG_ONLINE_AI_REQUESTS_PER_HOUR"]);
            const limit = onlineRequestLimit(process.env.MTG_ONLINE_AI_REQUESTS_PER_HOUR ?? env.MTG_ONLINE_AI_REQUESTS_PER_HOUR);
            const model = modelBroker(() => process.env.OPENAI_API_KEY || env.OPENAI_API_KEY, limit);
            const api = createOnlineApi({ worker, model });
            httpServer.once("close", () => {
                api.close();
                removeBundle();
            });
            server.middlewares.use((req, res, next) => {
                if (!req.url?.startsWith("/api/online/")) return next();
                const addresses = [...server.resolvedUrls?.local ?? [], ...server.resolvedUrls?.network ?? []];
                const origin = addresses.map(address => new URL(address)).find(url => url.host === req.headers.host);
                void api.handle(req, res, origin).catch(next);
            });
        } catch (error) {
            removeBundle();
            throw error;
        }
    }

    return {
        name: "mtg-online-table",
        apply: "serve",
        configResolved(config) { config.server.fs.deny.push("**/.vite/online/**"); },
        configureServer: mount,
        configurePreviewServer: mount,
    };
}
