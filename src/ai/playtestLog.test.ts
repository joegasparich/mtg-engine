import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import type { IncomingMessage,ServerResponse } from "node:http";
import { decisionsMiddleware } from "../../server/decisions.mjs";
import { latestGameWriter } from "../../server/latestGame.mjs";
import Game,{ game } from "@engine/Game";
import { ActionKind,DecisionKind } from "@engine/PlayerDecision";
import { StepIndex } from "@engine/Step";
import { addTestCard,startMainPhase } from "@engine/tests/testData";
import { cardData } from "~/index";
import { DecisionsPlayer } from "./decisionsPlayer";
import type { prepareOpenAIDecision } from "./openaiDecisions";
import { PlaytestLog } from "./playtestLog";

test("opening passes preserve the previous file, and the first play saves the buffered AI decisions in order", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mtg-latest-"));
    const path = join(dir, "logs/latest-game.jsonl");
    try {
        const write = latestGameWriter(dir);
        const upstream = vi.fn();
        const relay = decisionsMiddleware(() => "", upstream, write);
        Game.init();
        const human = game.addPlayer([]);
        const ai = game.addPlayer([]);
        const log = new PlaytestLog(game, async envelope => {
            const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(envelope))]), {
                method: "POST", url: "/api/game-log", headers: { host: "localhost", "content-type": "application/json" },
                socket: { remoteAddress: "127.0.0.1" },
            });
            const res = { writeHead: vi.fn(), end: vi.fn() };
            await relay(req as unknown as IncomingMessage, res as unknown as ServerResponse, vi.fn());
            expect(res.writeHead).toHaveBeenCalledWith(200, expect.anything());
        });
        startMainPhase();
        expect(existsSync(path)).toBe(false);
        const previous = { gameId: "previous", startedAt: 1, sequence: 1, entry: { type: "publicAction" } };
        write(previous);
        const saved = readFileSync(path, "utf8");
        const pass = game.currentDecision(human);
        if (pass.kind !== DecisionKind.Actions) throw new Error("Expected opening priority");
        game.submitDecision(human, pass.id, pass.options.findIndex(option => option.kind === ActionKind.Pass));
        const forest = addTestCard(cardData.find(c => c.name === "Forest"), ai, ai.battlefield);
        const send = vi.fn(async (request: ReturnType<typeof prepareOpenAIDecision>["request"]) => {
            const q = request.questions[0];
            const choice = q.choices.find(o => o.value.includes("Pass priority")).value;
            return { answers: [{ type: "choice", name: q.name, choice }], usage: { input_tokens: 42, output_tokens: 0, total_tokens: 42 } };
        });
        await new DecisionsPlayer(game, ai.id, send, vi.fn(), { log }).tick();
        expect(send).toHaveBeenCalledOnce();
        expect(readFileSync(path, "utf8")).toBe(saved);
        expect(forest.tapped).toBe(false);

        // The actual land play qualifies the game; previously buffered decisions are included.
        const land = addTestCard(cardData.find(c => c.name === "Forest"), human, human.hand);
        game.goToStep(StepIndex.SecondMain);
        const menu = game.currentDecision(human);
        if (menu.kind !== DecisionKind.Actions) throw new Error("Expected main-phase priority");
        expect(game.submitDecision(human, menu.id, menu.options.findIndex(o => o.kind === ActionKind.Play && o.source === land.id))).toBe(true);
        await vi.waitFor(() => expect(readFileSync(path, "utf8")).toContain("LandPlayed"));
        const lines = readFileSync(path, "utf8").trim().split("\n").map(line => JSON.parse(line));
        expect(lines.slice(1).map(e => e.sequence)).toEqual(lines.slice(1).map((_, i) => i + 1));
        const decision = lines.find(e => e.type === "decision");
        const result = lines.find(e => e.type === "decisionResult");
        expect(decision.request.questions[0].choices).toContainEqual({ value: result.apiAnswers[0].choice });
        expect(result).toMatchObject({ id: decision.id, accepted: true, usage: { input_tokens: 42, output_tokens: 0, total_tokens: 42 } });
        expect(upstream).not.toHaveBeenCalled();
        const beforeRetry = readFileSync(path, "utf8");
        const restart = latestGameWriter(dir);
        expect(restart(previous)).toBe(200);
        expect(restart({ ...lines[0], sequence: 1, entry: { type: "retry" } })).toBe(200);
        expect(readFileSync(path, "utf8")).toBe(beforeRetry);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});
