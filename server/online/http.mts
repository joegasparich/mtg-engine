import { createServer,type IncomingMessage,type ServerResponse } from "node:http";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { extname,resolve,sep } from "node:path";
import { callModel,type ModelRoute } from "../modelService.mjs";
import type { OnlineCommand } from "~/online/protocol";
import { OnlineTable } from "./table.mjs";
import type { ModelBroker } from "./gameDriver.mjs";

const cookieName = "mtg_online";
const minute = 60_000;
const mime: Readonly<Record<string, string>> = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json",
    ".png": "image/png",
    ".webp": "image/webp",
    ".svg": "image/svg+xml",
    ".jpg": "image/jpeg",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
    ".otf": "font/otf",
    ".txt": "text/plain; charset=utf-8",
};

export function modelBroker(getKey: () => string, hourlyLimit?: number, send: typeof fetch = fetch,
    now = Date.now): ModelBroker {
    let requests: number[] = [];
    return async (route: ModelRoute, body: unknown, signal?: AbortSignal) => {
        if (!getKey()) throw new Error("The server has no AI key configured.");
        if (signal?.aborted) throw signal.reason;
        if (hourlyLimit !== undefined) {
            const sentAt = now();
            requests = requests.filter(time => sentAt - time < 60 * minute);
            if (requests.length >= hourlyLimit)
                throw new Error("The server has reached its hourly bot request budget. Retry when the budget is available.");
            requests.push(sentAt);
        }
        const reply = await callModel(route, body, getKey, send, signal);
        if (reply.status !== 200)
            throw new Error("error" in reply.data ? String(reply.data.error) : "The AI request failed.");
        return reply.data;
    };
}

function token(req: IncomingMessage) {
    const value = req.headers.cookie?.split(";").map(part => part.trim())
        .find(part => part.startsWith(cookieName + "="))?.slice(cookieName.length + 1);
    return value && /^[0-9a-f-]{36}$/.test(value) ? value : undefined;
}

function reply(res: ServerResponse, status: number, data: unknown) {
    res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    res.end(JSON.stringify(data));
}

async function json(req: IncomingMessage) {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        size += chunk.length;
        if (size > 32_768) { req.resume(); return; }
        chunks.push(chunk);
    }
    try { return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown; }
    catch { return undefined; }
}

type OnlineOptions = { worker: URL; model: ModelBroker; now?: () => number };

function onlineHeaders(res: ServerResponse) {
    res.setHeader("x-content-type-options", "nosniff");
    res.setHeader("referrer-policy", "same-origin");
    res.setHeader("x-frame-options", "DENY");
}

function requestPath(req: IncomingMessage) {
    try { return decodeURIComponent((req.url ?? "/").split("?")[0]); }
    catch { return undefined; }
}

export function onlineRequestLimit(value?: string) {
    const budget = value?.trim();
    if (!budget) return undefined;
    const limit = Number(budget);
    if (!Number.isSafeInteger(limit) || limit < 0)
        throw new Error("Use a nonnegative integer for MTG_ONLINE_AI_REQUESTS_PER_HOUR.");
    return limit;
}

export function createOnlineApi(options: OnlineOptions) {
    const table = new OnlineTable(options.worker, options.model, options.now);
    const timers = setInterval(() => table.expire(), 1000);
    timers.unref();
    const rates = new Map<string, { since: number; hits: number }>();
    const streams = new Set<ServerResponse>();

    function allowed(key: string, limit: number) {
        const now = Date.now();
        if (rates.size > 512) {
            for (const [id, last] of rates) if (now - last.since >= minute) rates.delete(id);
            if (rates.size > 1024 && !rates.has(key)) return false;
        }
        let rate = rates.get(key);
        if (!rate || now - rate.since >= minute) {
            rate = { since: now, hits: 0 };
            rates.set(key, rate);
        }
        return ++rate.hits <= limit;
    }

    async function handle(req: IncomingMessage, res: ServerResponse, listenerOrigin?: URL) {
        onlineHeaders(res);
        if (!listenerOrigin || req.headers.host !== listenerOrigin.host)
            return reply(res, 421, { error: "Use the configured table URL." });
        const path = requestPath(req);
        if (!path) return reply(res, 400, { error: "Invalid path." });

        const session = token(req);
        const origin = req.headers.origin;
        if ((origin && origin !== listenerOrigin.origin)
            || (req.headers["sec-fetch-site"] && !["same-origin", "none"].includes(req.headers["sec-fetch-site"])))
            return reply(res, 403, { error: "Open the shared table on this site." });
        if (path === "/api/online/events") {
            if (req.method !== "GET") return reply(res, 405, { error: "Use GET." });
            if (!session) return reply(res, 401, { error: "Join the table first." });
            if (streams.size >= 128) return reply(res, 503, { error: "The table has too many viewers." });
            let latest: string | undefined;
            let blockedSince = 0;
            const write = (data: string) => {
                if (!res.destroyed && !res.write(data)) blockedSince = Date.now();
            };
            res.on("drain", () => {
                blockedSince = 0;
                if (latest === undefined) return;
                const queued = latest;
                latest = undefined;
                write(queued);
            });
            const disconnect = table.connect(session, snapshot => {
                const data = "data: " + JSON.stringify(snapshot) + "\n\n";
                if (blockedSince) latest = data;
                else write(data);
            });
            if (!disconnect) return reply(res, 401, { error: "Join the table in a new session or close another tab." });
            streams.add(res);
            res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8",
                "cache-control": "no-store, no-transform", "x-accel-buffering": "no" });
            res.flushHeaders();
            const ping = setInterval(() => {
                if (!blockedSince) write(": keepalive\n\n");
                else if (Date.now() - blockedSince > 30_000) res.destroy();
            }, 15_000);
            res.on("close", () => { clearInterval(ping); streams.delete(res); disconnect(); });
            return;
        }

        const joining = path === "/api/online/join";
        if (!joining && path !== "/api/online/command") return reply(res, 404, { error: "Unknown route." });
        if (req.method !== "POST") return reply(res, 405, { error: "Use POST." });
        if (origin !== listenerOrigin.origin) return reply(res, 403, { error: "Invalid request origin." });
        if (req.headers["content-type"]?.split(";")[0] !== "application/json")
            return reply(res, 415, { error: "Use JSON." });
        if (!allowed(joining ? "join:" + req.socket.remoteAddress : "session:" + session, joining ? 120 : 240))
            return reply(res, 429, { error: "Too many requests. Try again shortly." });

        const body = await json(req);
        if (!body || typeof body !== "object" || Array.isArray(body))
            return reply(res, 400, { error: "Invalid request." });
        if (joining) {
            const id = table.join(session);
            if (!id) return reply(res, 503, { error: "The table has too many viewers." });
            res.setHeader("set-cookie", cookieName + "=" + id + "; Path=/; HttpOnly; SameSite=Strict"
                + (listenerOrigin.protocol === "https:" ? "; Secure" : ""));
            return reply(res, 200, { joined: true });
        }
        if (!session) return reply(res, 401, { error: "Join the table first." });
        const error = await table.command(session, body as OnlineCommand);
        return error ? reply(res, 409, { error }) : reply(res, 200, { accepted: true });
    }

    function close() {
        clearInterval(timers);
        for (const stream of streams) stream.destroy();
        table.close();
    }

    return { handle, close };
}

export function createOnlineListeners(options: OnlineOptions & { origin: URL; localOrigin?: URL; assets: string }) {
    const api = createOnlineApi(options);
    async function handle(req: IncomingMessage, res: ServerResponse, listenerOrigin: URL) {
        const path = requestPath(req);
        if (path?.startsWith("/api/")) return api.handle(req, res, listenerOrigin);
        onlineHeaders(res);
        if (req.headers.host !== listenerOrigin.host) return reply(res, 421, { error: "Use the configured table URL." });
        if (!path) return reply(res, 400, { error: "Invalid path." });

        if (req.method !== "GET" && req.method !== "HEAD") return reply(res, 405, { error: "Use GET." });
        const asset = path === "/" ? "/online.html" : path;
        if (asset === "/online-board.html") res.setHeader("x-frame-options", "SAMEORIGIN");
        const file = resolve(options.assets, "." + asset);
        const type = mime[extname(asset)];
        if (!file.startsWith(resolve(options.assets) + sep) || !type
            || ["/index.html", "/single-player.html"].some(page => file === resolve(options.assets, "." + page))
            || file.startsWith(resolve(options.assets, "server") + sep) || asset.includes("\0"))
            return reply(res, 404, { error: "Page unavailable." });
        const contents = await stat(file).catch((): undefined => undefined);
        if (!contents?.isFile()) return reply(res, 404, { error: "Page unavailable." });
        res.writeHead(200, { "content-type": type, "content-length": contents.size,
            "cache-control": asset.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache" });
        if (req.method === "HEAD") res.end();
        else createReadStream(file).on("error", () => res.destroy()).pipe(res);
    }

    // Each address has its own HTTP origin checks. Both listeners use the same table above.
    let listeners = 0;
    function createListener(origin: URL) {
        const server = createServer({ requestTimeout: 30_000 }, (req, res) => {
            void handle(req, res, origin).catch(() => {
                if (res.headersSent) res.destroy();
                else reply(res, 500, { error: "The table could not process this request." });
            });
        });
        listeners++;
        server.once("close", () => {
            if (--listeners !== 0) return;
            api.close();
        });
        return server;
    }

    return { primary: createListener(options.origin), local: options.localOrigin && createListener(options.localOrigin) };
}
