import type { IncomingMessage } from "node:http";
import { isIP } from "node:net";
import { TLSSocket } from "node:tls";
import { loadEnv, type Connect, type Plugin, type ResolvedConfig } from "vite";
import { callModel,ModelRoute } from "./modelService.mjs";
import { latestGameWriter } from "./latestGame.mjs";

function ipHost(address = "") {
    const unscoped = address.split("%", 1)[0].toLowerCase();
    const mapped = unscoped.startsWith("::ffff:") ? unscoped.slice(7) : "";
    if (isIP(mapped) === 4) return mapped;
    const version = isIP(unscoped);
    if (version === 4) return unscoped;
    if (version === 6) return new URL(`http://[${unscoped}]`).hostname;
}

function isAllowedNetworkClient(req: IncomingMessage, allowedClient: string | undefined) {
    const { remoteAddress, localAddress, localPort } = req.socket;
    if (!allowedClient || ipHost(remoteAddress) !== allowedClient) return false;
    const host = ipHost(localAddress);
    if (!host || !localPort) return false;
    // Match the socket's listening address so a DNS name cannot rebind to the relay.
    const protocol = req.socket instanceof TLSSocket ? "https" : "http";
    return req.headers.host === new URL(`${protocol}://${host}:${localPort}`).host;
}

// The playtest server owns the credential. Network access is opt-in for one client IP.
export function decisionsMiddleware(getKey: () => string, send: typeof fetch = fetch,
    writeLog?: ReturnType<typeof latestGameWriter>, allowedClientIP?: string): Connect.NextHandleFunction {
    const allowedClient = ipHost(allowedClientIP?.trim());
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
        const local = localHost && (address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1");
        if (!local) {
            if (route === "/api/game-log") return reply(403, { error: "The game log is only available on localhost." });
            if (!isAllowedNetworkClient(req, allowedClient)) return reply(403, {
                error: "Open the playtest on localhost, or allow this device with MTG_PLAYTEST_CLIENT_IP and use the server's network IP.",
            });
        }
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
    const middleware = () => {
        const envDir = config.envDir || config.root;
        const { MTG_PLAYTEST_CLIENT_IP } = loadEnv(config.mode, envDir, "MTG_PLAYTEST_CLIENT_IP");
        return decisionsMiddleware(() =>
            process.env.OPENAI_API_KEY || loadEnv(config.mode, envDir, "OPENAI_API_KEY").OPENAI_API_KEY,
            fetch, latestGameWriter(config.root), MTG_PLAYTEST_CLIENT_IP);
    };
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
