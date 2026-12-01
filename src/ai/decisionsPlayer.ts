import type Game from "@engine/Game";
import { prepareOpenAIDecision } from "./openaiDecisions";

type Prepared = ReturnType<typeof prepareOpenAIDecision>;
type Send = (request: Prepared["request"]) => Promise<Parameters<Prepared["submitResponse"]>[0]>;

export async function requestDecision(request: Prepared["request"]) {
    const response = await fetch(`${import.meta.env.BASE_URL}api/decisions`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request),
        signal: AbortSignal.timeout(55_000),
    });
    if (!response.headers.get("content-type")?.includes("application/json"))
        throw new Error("Start the local playtest with npm start to connect to the Decisions API.");
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || `Decision request failed (HTTP ${response.status}).`);
    return result;
}

export class DecisionsPlayer {
    private pending = false;
    private failed = false;

    constructor(private readonly game: Game, private readonly seat: number, private readonly send: Send,
        private readonly status: (message: string, retry: boolean) => void) {}

    retry() {
        this.failed = false;
        this.status("", false);
    }

    // Called after the engine settles. Declaration edits may lead to a new decision without a game event.
    async tick() {
        if (this.pending || this.failed || this.game.decisionPlayer?.id !== this.seat) return;
        const decision = this.game.currentDecision(this.seat);
        if (!decision) return;
        this.pending = true;
        try {
            const prepared = prepareOpenAIDecision(this.game, this.seat, decision.id);
            let accepted: boolean;
            if (prepared.request) {
                this.status(`Player ${this.seat} is choosing…`, false);
                accepted = prepared.submitResponse(await this.send(prepared.request));
            } else accepted = prepared.submitOnlyChoice();
            if (!accepted && this.game.currentDecision(this.seat)?.id === decision.id)
                throw new Error("OpenAI returned an unusable choice. Retry this decision.");
            this.status("", false);
        } catch (error) {
            if (this.game.currentDecision(this.seat)?.id === decision.id) {
                this.failed = true;
                this.status(error instanceof Error ? error.message : "Decision request failed.", true);
            } else this.status("", false);
        } finally {
            this.pending = false;
        }
    }
}
