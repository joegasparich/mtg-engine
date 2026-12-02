import { loadEnv, type Connect, type Plugin, type ResolvedConfig } from "vite";
import { callModel,ModelRoute } from "./modelService.mjs";
import { latestGameWriter } from "./latestGame.mjs";

// The playtest server owns the credential. Only a local browser can use this relay.
export function decisionsMiddleware(getKey: () => string, send: typeof fetch = fetch, writeLog?: ReturnType<typeof latestGameWriter>): Connect.NextHandleFunction {
    return async (req, res, next) => {
        const route = req.url?.split("?")[0];
        const tableChat = route === "/api/table-chat";
        const draft = route === "/api/draft";
        if (!draft && !tableChat && route !== "/api/decisions" && !(route === "/api/game-log" && writeLog)) return next();
        const reply = (status: number, data: unknown) => {
            res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
            res.end(JSON.stringify(data));
        };
        const address = req.socket.remoteAddress;
        const localHost = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(req.headers.host ?? "");
        if (!localHost || (address !== "127.0.0.1" && address !== "::1" && address !== "::ffff:127.0.0.1"))
            return reply(403, { error: "Open the playtest on localhost to use the AI opponent." });
        const origin = req.headers.origin;
        if (origin && origin !== `http://${req.headers.host}` && origin !== `https://${req.headers.host}`)
            return reply(403, { error: "Invalid request origin." });
        if (req.method !== "POST") return reply(405, { error: "Use POST." });
        if (req.headers["content-type"]?.split(";")[0] !== "application/json")
            return reply(415, { error: "Expected a JSON decision request." });

        let request;
        try {
            const chunks: Buffer[] = [];
            let length = 0;
            for await (const chunk of req) {
                length += chunk.length;
                if (length > (route === "/api/game-log" ? 4_000_000 : 2_000_000)) return reply(413, { error: "Payload is too large." });
                chunks.push(chunk);
            }
            request = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        } catch {
            return reply(400, { error: "Invalid decision payload." });
        }
        if (route === "/api/game-log") {
            try {
                const status = writeLog(request);
                return reply(status, { saved: status === 200 });
            } catch { return reply(500, { error: "Could not write the latest game log." }); }
        }
        const result = await callModel(route as ModelRoute, request, getKey, send);
        reply(result.status, result.data);
    };
}

export function decisionsPlugin(): Plugin {
    let config: ResolvedConfig;
    const middleware = () => decisionsMiddleware(() =>
        process.env.OPENAI_API_KEY || loadEnv(config.mode, config.envDir || config.root, "OPENAI_API_KEY").OPENAI_API_KEY,
        fetch, latestGameWriter(config.root));
    return {
        name: "mtg-decisions",
        config: () => ({ server: { watch: { ignored: ["**/logs/latest-game.jsonl*"] } } }),
        configResolved(resolved) {
            config = resolved;
            config.server.fs.deny.push("**/logs/latest-game.jsonl*");
        },
        configureServer(server) { server.middlewares.use(middleware()); },
        configurePreviewServer(server) { server.middlewares.use(middleware()); },
    };
}
