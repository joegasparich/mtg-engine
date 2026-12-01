import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

// One local file. A new game takes its place only when the client submits its first qualified entry.
export function latestGameWriter(root: string) {
    const path = join(root, "logs", "latest-game.jsonl");
    let latest: { gameId: string; startedAt: number; sequence: number } | undefined;
    return (body: { gameId: string; startedAt: number; sequence: number; entry: { type: string } }) => {
        if (typeof body?.gameId !== "string" || body.gameId.length > 80 || !Number.isSafeInteger(body.startedAt)
            || !Number.isSafeInteger(body.sequence) || body.sequence < 1 || typeof body.entry?.type !== "string") return 400;
        if (!latest && existsSync(path)) {
            const data = readFileSync(path, "utf8").trimEnd();
            const header = JSON.parse(data.slice(0, data.indexOf("\n")));
            const last = JSON.parse(data.slice(data.lastIndexOf("\n") + 1));
            latest = { gameId: header.gameId, startedAt: header.startedAt, sequence: last.sequence };
        }
        const { gameId, startedAt, sequence, entry } = body;
        const line = JSON.stringify({ ...entry, sequence }) + "\n";
        if (latest?.gameId === gameId) {
            if (sequence <= latest.sequence) return 200;
            if (sequence !== latest.sequence + 1) return 409;
            appendFileSync(path, line);
        } else {
            if (latest && (startedAt < latest.startedAt || (startedAt === latest.startedAt && gameId < latest.gameId))) return 200;
            if (sequence !== 1) return 409;
            mkdirSync(dirname(path), { recursive: true });
            writeFileSync(path + ".tmp", JSON.stringify({ type: "game", gameId, startedAt }) + "\n" + line, { mode: 0o600 });
            renameSync(path + ".tmp", path);
        }
        latest = { gameId, startedAt, sequence };
        return 200;
    };
}
