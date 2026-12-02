import { fileURLToPath } from "node:url";
import { isMainThread } from "node:worker_threads";
import { createOnlineServer,modelBroker } from "./http.mjs";
import { runGameWorker } from "./gameWorker.mjs";

if (isMainThread && process.argv[1] === fileURLToPath(import.meta.url)) {
    const port = Number(process.env.MTG_ONLINE_PORT ?? 4174);
    const origin = new URL(process.env.MTG_ONLINE_ORIGIN ?? "http://localhost:" + port);
    const budget = process.env.MTG_ONLINE_AI_REQUESTS_PER_HOUR?.trim();
    const limit = budget ? Number(budget) : undefined;
    if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 0))
        throw new Error("Use a nonnegative integer for MTG_ONLINE_AI_REQUESTS_PER_HOUR.");
    if (!["http:", "https:"].includes(origin.protocol) || origin.href !== origin.origin + "/")
        throw new Error("Set MTG_ONLINE_ORIGIN to the site's origin, such as https://magic.example.com.");
    const server = createOnlineServer({ origin, assets: fileURLToPath(new URL("../", import.meta.url)),
        worker: new URL(import.meta.url), model: modelBroker(() => process.env.OPENAI_API_KEY, limit) });
    server.listen(port, process.env.MTG_ONLINE_HOST ?? "127.0.0.1", () => {
        console.log("Shared table available at " + origin.origin);
    });
} else if (!isMainThread) {
    runGameWorker();
}

export { createOnlineServer,modelBroker };
export { GameDriver } from "./gameDriver.mjs";
