import type Game from "@engine/Game";
import { ActionKind,DecisionKind } from "@engine/PlayerDecision";
import { prepareOpenAIDecision } from "./openaiDecisions";
import type { PlaytestLog } from "./playtestLog";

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
        private readonly status: (message: string, retry: boolean) => void, private readonly log?: PlaytestLog) {}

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
            this.log?.record({ type: "decision", id: decision.id, seat: this.seat, request: prepared.request,
                forced: prepared.request ? undefined : { decision, observation: this.game.observe(this.seat), answer: prepared.onlyAnswer } });
            let answer = prepared.onlyAnswer;
            let apiAnswers: Awaited<ReturnType<Send>>["answers"];
            if (prepared.request) {
                this.status("OpenAI is choosing…", false);
                const response = await this.send(prepared.request);
                apiAnswers = response?.answers;
                answer = prepared.answerForResponse(response);
            }
            if (decision.kind === DecisionKind.Actions && typeof answer === "number") {
                const kind = decision.options[answer].kind;
                if (![ActionKind.Pass, ActionKind.Advance, ActionKind.Confirm].includes(kind))
                    await new Promise(resolve => setTimeout(resolve, 500));
            }
            const accepted = answer !== undefined && this.game.submitDecision(this.seat, decision.id, answer);
            this.log?.record({ type: "decisionResult", id: decision.id, seat: this.seat, apiAnswers, answer, accepted });
            if (!accepted && this.game.currentDecision(this.seat)?.id === decision.id)
                throw new Error("OpenAI returned an unusable choice. Retry this decision.");
            this.status("", false);
        } catch (error) {
            this.log?.record({ type: "decisionError", id: decision.id, seat: this.seat,
                message: error instanceof Error ? error.message : "Decision request failed." });
            if (this.game.currentDecision(this.seat)?.id === decision.id) {
                this.failed = true;
                this.status(error instanceof Error ? error.message : "Decision request failed.", true);
            } else this.status("", false);
        } finally {
            this.pending = false;
        }
    }
}
