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

export function createOnlineListeners(options: {
    origin: URL;
    localOrigin?: URL;
    assets: string;
    worker: URL;
    model: ModelBroker;
    now?: () => number;
}) {
    const table = new OnlineTable(options.worker, options.model, options.now);
    const timers = setInterval(() => table.expire(), 1000);
    timers.unref();
    const rates = new Map<string, { since: number; hits: number }>();
    let streamCount = 0;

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

    async function handle(req: IncomingMessage, res: ServerResponse, listenerOrigin: URL) {
        res.setHeader("x-content-type-options", "nosniff");
        res.setHeader("referrer-policy", "same-origin");
        res.setHeader("x-frame-options", "DENY");
        if (req.headers.host !== listenerOrigin.host) return reply(res, 421, { error: "Use the configured table URL." });
        let path: string;
        try { path = decodeURIComponent((req.url ?? "/").split("?")[0]); }
        catch { return reply(res, 400, { error: "Invalid path." }); }

        const session = token(req);
        if (path.startsWith("/api/")) {
            const origin = req.headers.origin;
            if ((origin && origin !== listenerOrigin.origin)
                || (req.headers["sec-fetch-site"] && !["same-origin", "none"].includes(req.headers["sec-fetch-site"])))
                return reply(res, 403, { error: "Open the shared table on this site." });
            if (path === "/api/online/events") {
                if (req.method !== "GET") return reply(res, 405, { error: "Use GET." });
                if (!session) return reply(res, 401, { error: "Join the table first." });
                if (streamCount >= 128) return reply(res, 503, { error: "The table has too many viewers." });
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
                streamCount++;
                res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8",
                    "cache-control": "no-store, no-transform", "x-accel-buffering": "no" });
                res.flushHeaders();
                const ping = setInterval(() => {
                    if (!blockedSince) write(": keepalive\n\n");
                    else if (Date.now() - blockedSince > 30_000) res.destroy();
                }, 15_000);
                res.on("close", () => { clearInterval(ping); streamCount--; disconnect(); });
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

        if (req.method !== "GET" && req.method !== "HEAD") return reply(res, 405, { error: "Use GET." });
        const asset = path === "/" ? "/online.html" : path;
        const file = resolve(options.assets, "." + asset);
        const type = mime[extname(asset)];
        if (!file.startsWith(resolve(options.assets) + sep) || !type || file === resolve(options.assets, "index.html")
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
            clearInterval(timers);
            table.close();
        });
        return server;
    }

    return { primary: createListener(options.origin), local: options.localOrigin && createListener(options.localOrigin) };
}
