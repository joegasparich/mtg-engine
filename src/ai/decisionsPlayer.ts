import { targetCandidates,type ActionTarget } from "@engine/actions/PlayerActionManager";
import type { CardObject } from "@engine/GameObject";
import type Game from "@engine/Game";
import { ActionKind,DecisionKind,type DecisionAnswer,type PlayerDecision } from "@engine/PlayerDecision";
import { StepIndex } from "@engine/Step";
import { prepareOpenAIDecision } from "./openaiDecisions";
import { AIMode,DecisionModel,type DecisionAPI,type DecisionExplanation } from "./decisionModel.mjs";
import type { DecisionUsage } from "./decisionUsage";
import { automaticTurnAction,combatShortcutAction,isSkippingCombat,type TurnPlan,TurnShortcut } from "./turnShortcut";
import type { PlaytestLog } from "./playtestLog";
import type { BotPersonality } from "./botPersonalities";
import type { TableChat } from "./tableChat";
import { TableChatAction,TableChatMessageKind } from "./tableChatProtocol.mjs";

type Prepared = ReturnType<typeof prepareOpenAIDecision>;
type Send = (request: Prepared["request"]) => Promise<Parameters<Prepared["submitResponse"]>[0] & { usage?: DecisionUsage }>;

function apiForDecision(game: Game, decision: PlayerDecision, selection: AIMode, combatDeclaration: boolean, escalated: boolean): DecisionAPI {
    if (selection === AIMode.Dynamic) return combatDeclaration || escalated ? AIMode.Responses : AIMode.Decisions;
    if (selection === AIMode.Decisions || escalated) return selection;
    const step = game.currentStepIndex;
    if (decision.kind === DecisionKind.CombatDamage) return AIMode.Decisions;
    if (step === StepIndex.Main || step === StepIndex.SecondMain) return selection;
    // A cast, activation, or combat declaration ends the opening round, even if the stack is now empty.
    if (decision.kind === DecisionKind.Actions && game.isStepStartPriority) return AIMode.Decisions;
    return selection;
}

export async function requestDecision(request: Prepared["request"]) {
    const response = await fetch(`${import.meta.env.BASE_URL}api/decisions`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request),
        signal: AbortSignal.timeout(request.api === AIMode.Decisions ? 55_000 : 190_000),
    });
    if (!response.headers.get("content-type")?.includes("application/json"))
        throw new Error("Start the local playtest with npm start to connect to the AI opponent.");
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || `Decision request failed (HTTP ${response.status}).`);
    return result;
}

export class DecisionsPlayer {
    private pending = false;
    private failed = false;
    private turnPlan?: TurnPlan;
    private escalation?: { id: number; selection: AIMode };
    private postedAtDecision?: number;
    private scratchpad = "";

    private readonly history: DecisionExplanation[] = [];

    constructor(private readonly game: Game, private readonly seat: number, private readonly send: Send,
        private readonly status: (message: string, retry: boolean) => void, private readonly options: {
            log?: PlaytestLog;
            previewTargets?: (source: CardObject, targets: readonly ActionTarget[]) => Promise<void>;
            getMode?: () => AIMode;
            getResponsesModel?: () => DecisionModel;
            recordUsage?: (usage: DecisionUsage | undefined, model: DecisionModel) => void;
            onExplanation?: (entry: DecisionExplanation) => void;
            onScratchpadChange?: (notes: string) => void;
            deckGuidance?: string;
            personality?: BotPersonality;
            tableChat?: TableChat;
        } = {}) {}

    retry() {
        this.failed = false;
        this.status("", false);
    }

    private previewChoice(decision: PlayerDecision, answer: DecisionAnswer) {
        if (!this.game.canSubmitDecision(this.seat, decision.id, answer)) return;
        const preview = this.options.previewTargets;
        if (preview && decision.kind === DecisionKind.Targets && Array.isArray(answer) && answer.length) {
            const request = this.game.pendingTargeter;
            const candidates = targetCandidates(request);
            return preview(request.source, answer.map(index => candidates[index]));
        } else if (decision.kind === DecisionKind.Actions && typeof answer === "number" && !this.game.declarationPlayer) {
            const action = decision.options[answer];
            if (![ActionKind.Pass, ActionKind.Advance, ActionKind.Confirm].includes(action.kind)) {
                return new Promise<void>(resolve => setTimeout(resolve, 500));
            }
        }
    }

    // Called after the engine settles. Declaration edits may lead to a new decision without a game event.
    async tick() {
        if (this.pending || this.failed) return;
        const decision = this.game.currentDecision(this.seat);
        if (!decision) return;
        this.pending = true;
        try {
            const selection = this.options.getMode?.() ?? AIMode.Decisions;
            // Withdraw keeps Responses on the declaration after the last available creature has been assigned.
            const combatDeclaration = decision.kind === DecisionKind.Actions
                && decision.options.some(({ kind }) => kind === ActionKind.Attack || kind === ActionKind.Block || kind === ActionKind.Withdraw);
            const usesScratchpad = selection === AIMode.Responses;
            const escalated = this.escalation?.id === decision.id && this.escalation.selection === selection;
            const api = apiForDecision(this.game, decision, selection, combatDeclaration, escalated);
            const model = api === AIMode.Decisions ? DecisionModel.Luna : this.options.getResponsesModel?.() ?? DecisionModel.Sol;
            const { tableChat, personality, deckGuidance } = this.options;
            // A shortcut chosen before switching modes cannot skip the opponent's windows in Responses.
            if (usesScratchpad && this.turnPlan?.shortcut === TurnShortcut.EndTurnAndSkip)
                this.turnPlan = { ...this.turnPlan, shortcut: TurnShortcut.EndTurn };
            const plan = this.turnPlan;
            const skipCombat = isSkippingCombat(this.game, this.seat, plan);
            let automatic: number | undefined;
            if (skipCombat && decision.kind === DecisionKind.Actions) {
                automatic = combatShortcutAction(this.game, decision);
            } else if (plan && plan.shortcut !== TurnShortcut.SkipCombat && !(combatDeclaration && selection !== AIMode.Decisions)) {
                automatic = automaticTurnAction(this.game, decision, plan);
            }
            const prepared = prepareOpenAIDecision(this.game, this.seat, decision.id, {
                api, model, mode: selection, history: this.history, scratchpad: usesScratchpad ? this.scratchpad : undefined,
                candidates: automatic === undefined ? undefined : [{ label: plan.shortcut, answer: automatic }],
                skipCombat, onShortcut: next => { this.turnPlan = next; },
                deckGuidance, personality,
                chat: tableChat && { deals: tableChat.recentDeals(), canPost: this.postedAtDecision !== decision.id },
            });
            this.options.log?.record({ type: "decision", id: decision.id, seat: this.seat, request: prepared.request,
                forced: prepared.request ? undefined : { decision, observation: this.game.observe(this.seat), answer: prepared.onlyAnswer } });
            let scratchpadUpdate: string | null | undefined;
            let explanation: DecisionExplanation | undefined;
            let shortcut: TurnShortcut | undefined;
            let answer = prepared.onlyAnswer;
            let submit = prepared.submitOnlyChoice;
            let apiAnswers: Awaited<ReturnType<Send>>["answers"];
            let usage: DecisionUsage | undefined;
            if (prepared.request) {
                const thinkingHarder = escalated || (selection === AIMode.Dynamic && api === AIMode.Responses);
                this.status(thinkingHarder ? "Responses is thinking harder…" : "Choosing…", false);
                const response = await this.send(prepared.request);
                usage = response?.usage;
                this.options.recordUsage?.(usage, model);
                apiAnswers = response?.answers;
                const selected = prepared.choiceForResponse(response);
                if (selected === TableChatAction.Post || selected === TableChatAction.PostAndWait) {
                    this.postedAtDecision = decision.id;
                    this.options.log?.record({ type: "decisionResult", id: decision.id, seat: this.seat, api, model,
                        apiAnswers, usage, tableChat: selected, accepted: false });
                    this.status("Writing to table chat…", false);
                    const isCurrent = () => this.game.currentDecision(this.seat)?.id === decision.id;
                    const message = await tableChat.post(this.seat, selected, isCurrent);
                    if (message?.kind === TableChatMessageKind.Deal && selected === TableChatAction.PostAndWait && isCurrent()) {
                        this.status("Waiting for table chat…", false);
                        await new Promise<void>(resolve => setTimeout(resolve, 1_000));
                    }
                    this.status("", false);
                    return;
                }
                if (selected === AIMode.Responses) {
                    const current = this.game.currentDecision(this.seat)?.id === decision.id;
                    if (current) this.escalation = { id: decision.id, selection };
                    this.options.log?.record({ type: "decisionResult", id: decision.id, seat: this.seat, api, model,
                        apiAnswers, usage, escalatedTo: current ? selected : undefined, accepted: false });
                    this.status(current ? "Responses is thinking harder…" : "", false);
                    return;
                }
                scratchpadUpdate = selected?.scratchpad;
                answer = selected?.answer;
                submit = selected?.submit;
                shortcut = selected?.shortcut;
                if (selected?.reason) {
                    const { turn, stepName } = prepared.request.input[1].content[1].data.observation;
                    explanation = { turn, step: stepName, source: "sourceName" in decision ? decision.sourceName : undefined,
                        prompt: "prompt" in decision ? decision.prompt : undefined, choice: selected.choice, reason: selected.reason };
                }
            }
            const preview = submit && this.previewChoice(decision, answer);
            if (preview) await preview;
            const accepted = submit?.() ?? false;
            if (accepted && usesScratchpad && api !== AIMode.Decisions && typeof scratchpadUpdate === "string") {
                this.scratchpad = scratchpadUpdate.trim();
                this.options.onScratchpadChange?.(this.scratchpad);
            }
            if (accepted && explanation) {
                this.history.push(explanation);
                this.options.onExplanation?.(explanation);
            }
            this.options.log?.record({ type: "decisionResult", id: decision.id, seat: this.seat, api, model, apiAnswers, usage, answer, shortcut: shortcut ?? (skipCombat || automatic !== undefined ? plan.shortcut : undefined), accepted });
            if (!accepted && this.game.currentDecision(this.seat)?.id === decision.id)
                throw new Error("OpenAI returned an unusable choice. Retry this decision.");
            this.status("", false);
        } catch (error) {
            this.options.log?.record({ type: "decisionError", id: decision.id, seat: this.seat,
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
