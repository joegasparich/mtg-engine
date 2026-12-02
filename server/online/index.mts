import { isIPv4 } from "node:net";
import { fileURLToPath } from "node:url";
import { isMainThread } from "node:worker_threads";
import { createOnlineListeners,modelBroker } from "./http.mjs";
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
    const host = process.env.MTG_ONLINE_HOST ?? "127.0.0.1";
    const directNetworkAccess = isIPv4(host) && host !== "0.0.0.0" && !host.startsWith("127.")
        && origin.protocol === "http:" && origin.hostname === host && Number(origin.port || 80) === port;
    const localOrigin = directNetworkAccess ? new URL("http://localhost:" + port) : undefined;
    const { primary, local } = createOnlineListeners({ origin, localOrigin, assets: fileURLToPath(new URL("../", import.meta.url)),
        worker: new URL(import.meta.url), model: modelBroker(() => process.env.OPENAI_API_KEY, limit) });
    primary.listen(port, host, () => {
        console.log("Shared table available at " + origin.origin);
    });
    local?.listen(port, "127.0.0.1", () => {
        console.log("Same table available at " + localOrigin.origin);
    });
} else if (!isMainThread) {
    runGameWorker();
}

export { createOnlineListeners,modelBroker };
export { GameDriver } from "./gameDriver.mjs";
