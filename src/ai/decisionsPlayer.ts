import { targetCandidates,type ActionTarget } from "@engine/actions/PlayerActionManager";
import type { CardObject } from "@engine/GameObject";
import type Game from "@engine/Game";
import { ActionKind,DecisionKind,type DecisionAnswer,type PlayerDecision } from "@engine/PlayerDecision";
import { StepIndex } from "@engine/Step";
import { prepareOpenAIDecision,prepareTurnPlan } from "./openaiDecisions";
import { AIMode,DecisionModel,defaultResponsesModel,type DecisionAPI,type DecisionExplanation } from "./decisionModel.mjs";
import type { DecisionUsage } from "./decisionUsage";
import { automaticTurnAction,combatShortcutAction,isSkippingCombat,type TurnPlan,TurnShortcut } from "./turnShortcut";
import type { PlaytestLog } from "./playtestLog";
import type { BotPersonality } from "./botPersonalities";
import type { TableChat } from "./tableChat";
import type { ThreatAssessment,ThreatAssessmentRequest,ThreatAssessmentResponse } from "./threatProtocol.mjs";
import type { TurnThreatAssessment } from "./turnThreatAssessment";

type Prepared = ReturnType<typeof prepareOpenAIDecision>;
type Send = (request: Prepared["request"]) => Promise<Parameters<Prepared["submitResponse"]>[0] & { usage?: DecisionUsage }>;
type SendTurnPlan = (request: ReturnType<typeof prepareTurnPlan>) => Promise<{ scratchpad: string; usage?: DecisionUsage }>;

const chatExplanationLimit = 6;

function apiForDecision(game: Game, decision: PlayerDecision, selection: AIMode, escalated: boolean): DecisionAPI {
    if (selection === AIMode.Dynamic) return AIMode.Decisions;
    if (selection === AIMode.Decisions || escalated) return selection;
    const step = game.currentStepIndex;
    if (decision.kind === DecisionKind.CombatDamage) return AIMode.Decisions;
    if (step === StepIndex.Main || step === StepIndex.SecondMain) return selection;
    // A cast, activation, or combat declaration ends the opening round, even if the stack is now empty.
    if (decision.kind === DecisionKind.Actions && game.isStepStartPriority) return AIMode.Decisions;
    return selection;
}

async function requestAI(request: Prepared["request"] | ReturnType<typeof prepareTurnPlan> | ThreatAssessmentRequest, signal?: AbortSignal) {
    const timeout = AbortSignal.timeout(request.api === AIMode.Decisions ? 55_000 : 190_000);
    const response = await fetch(`${import.meta.env.BASE_URL}api/decisions`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!response.headers.get("content-type")?.includes("application/json"))
        throw new Error("Start the local playtest with npm start to connect to the AI opponent.");
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || `Decision request failed (HTTP ${response.status}).`);
    return result;
}

export const requestDecision: Send = requestAI;
export const requestThreatAssessment: (request: ThreatAssessmentRequest, signal: AbortSignal) => Promise<ThreatAssessmentResponse> = requestAI;

export class DecisionsPlayer {
    private pending = false;
    private failed = false;
    private turnPlan?: TurnPlan;
    private escalation?: { id: number; selection: AIMode };
    private consideredChat = 0;
    private scratchpad = "";
    private plannedTurn?: number;

    private readonly history: DecisionExplanation[] = [];

    constructor(private readonly game: Game, private readonly seat: number, private readonly send: Send,
        private readonly status: (message: string, retry: boolean) => void, private readonly options: {
            log?: Pick<PlaytestLog, "record">;
            previewTargets?: (source: CardObject, targets: readonly ActionTarget[]) => Promise<void>;
            getMode?: () => AIMode;
            getResponsesModel?: () => DecisionModel;
            recordUsage?: (usage: DecisionUsage | undefined, model: DecisionModel) => void;
            onExplanation?: (entry: DecisionExplanation) => void;
            onScratchpadChange?: (notes: string) => void;
            sendTurnPlan?: SendTurnPlan;
            waitForResume?: () => Promise<void> | undefined;
            deckGuidance?: string;
            personality?: BotPersonality;
            tableChat?: TableChat;
            threats?: TurnThreatAssessment;
        } = {}) {
        options.tableChat?.registerSpeakerNotes(seat, () => ({
            scratchpad: this.scratchpad || undefined,
            recentExplanations: this.history.slice(-chatExplanationLimit),
        }));
    }

    retry() {
        this.failed = false;
        this.status("", false);
    }

    private needsTurnPlan() {
        return this.game.currentTurnPlayer()?.id === this.seat && this.game.turnNumber !== this.plannedTurn
            && this.options.getMode?.() === AIMode.Dynamic;
    }

    holdDrawPriority() {
        return this.game.currentStepIndex === StepIndex.Draw && this.needsTurnPlan();
    }

    private setScratchpad(notes: string) {
        this.scratchpad = notes.trim();
        this.options.onScratchpadChange?.(this.scratchpad);
    }

    private async planTurn(decision: PlayerDecision, threatAssessment: ThreatAssessment | undefined) {
        const { deckGuidance, personality, tableChat, sendTurnPlan = requestAI } = this.options;
        const turn = this.game.turnNumber;
        const request = prepareTurnPlan(this.game, this.seat, {
            model: this.options.getResponsesModel?.(), deckGuidance, personality, history: this.history,
            scratchpad: this.scratchpad, chat: tableChat?.contextFor(this.seat, decision.id), threatAssessment,
        });
        this.status("Planning turn…", false);
        this.options.log?.record({ type: "turnPlan", id: decision.id, seat: this.seat, request });
        const { scratchpad, usage } = await sendTurnPlan(request);
        this.options.recordUsage?.(usage, request.model);
        if (this.game.currentDecision(this.seat)?.id !== decision.id) return;
        if (typeof scratchpad !== "string" || !scratchpad.trim())
            throw new Error("OpenAI returned an invalid turn plan. Retry this decision.");
        this.plannedTurn = turn;
        this.setScratchpad(scratchpad);
        this.options.log?.record({ type: "turnPlanResult", id: decision.id, seat: this.seat, scratchpad: this.scratchpad, usage });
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
        if (this.pending || this.failed || this.options.waitForResume?.()) return;
        const decision = this.game.currentDecision(this.seat);
        if (!decision) return;
        this.pending = true;
        try {
            const { tableChat, personality, deckGuidance, waitForResume, threats } = this.options;
            const pendingAssessment = threats?.current();
            let threatAssessment: ThreatAssessment | undefined;
            if (pendingAssessment) {
                threatAssessment = await pendingAssessment;
                await waitForResume?.();
                if (this.game.currentDecision(this.seat)?.id !== decision.id) return;
            }
            // 504.1–2: Plan at the first action window after the turn-based draw, or in main if draw was skipped.
            if (decision.kind === DecisionKind.Actions && this.game.currentStepIndex >= StepIndex.Draw && this.needsTurnPlan()) {
                await this.planTurn(decision, threatAssessment);
                await waitForResume?.();
                if (this.game.currentDecision(this.seat)?.id !== decision.id) {
                    this.status("", false);
                    return;
                }
            }
            const negotiation = tableChat?.beforeDecision(decision);
            if (negotiation) {
                this.status("Negotiating…", false);
                await negotiation;
                await waitForResume?.();
                if (this.game.currentDecision(this.seat)?.id !== decision.id) {
                    this.status("", false);
                    return;
                }
            }
            const exchangeId = tableChat?.exchangeFor(decision.id);
            const chatRevision = tableChat?.revisionFor(this.seat) ?? 0;
            if (chatRevision > this.consideredChat && (decision.kind !== DecisionKind.Actions
                || decision.options.some(option => ![ActionKind.Pass, ActionKind.Advance, ActionKind.Confirm].includes(option.kind)))) {
                this.consideredChat = chatRevision;
                this.turnPlan = undefined;
            }
            const selection = this.options.getMode?.() ?? AIMode.Decisions;
            // Withdraw keeps Responses on the declaration after the last available creature has been assigned.
            const combatDeclaration = decision.kind === DecisionKind.Actions
                && decision.options.some(({ kind }) => kind === ActionKind.Attack || kind === ActionKind.Block || kind === ActionKind.Withdraw);
            const usesScratchpad = selection !== AIMode.Decisions;
            const escalated = this.escalation?.id === decision.id && this.escalation.selection === selection;
            const api = apiForDecision(this.game, decision, selection, escalated);
            const model = api === AIMode.Decisions ? DecisionModel.Luna : this.options.getResponsesModel?.() ?? defaultResponsesModel;
            // A shortcut chosen before switching modes cannot skip the opponent's windows in Responses.
            if (selection === AIMode.Responses && this.turnPlan?.shortcut === TurnShortcut.EndTurnAndSkip)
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
                chat: tableChat?.contextFor(this.seat, decision.id), threatAssessment,
            });
            this.options.log?.record({ type: "decision", id: decision.id, seat: this.seat, exchangeId, request: prepared.request,
                forced: prepared.request ? undefined : { decision, observation: this.game.observe(this.seat), answer: prepared.onlyAnswer } });
            let scratchpadUpdate: string | null | undefined;
            let explanation: DecisionExplanation | undefined;
            let shortcut: TurnShortcut | undefined;
            let answer = prepared.onlyAnswer;
            let submit = prepared.submitOnlyChoice;
            let apiAnswers: Awaited<ReturnType<Send>>["answers"];
            let usage: DecisionUsage | undefined;
            if (prepared.request) {
                this.status(escalated ? "Responses is thinking harder…" : "Choosing…", false);
                const response = await this.send(prepared.request);
                usage = response?.usage;
                this.options.recordUsage?.(usage, model);
                apiAnswers = response?.answers;
                const selected = prepared.choiceForResponse(response);
                if (selected === AIMode.Responses) {
                    const current = this.game.currentDecision(this.seat)?.id === decision.id;
                    if (current) this.escalation = { id: decision.id, selection };
                    this.options.log?.record({ type: "decisionResult", id: decision.id, seat: this.seat, api, model, exchangeId,
                        apiAnswers, usage, escalatedTo: current ? selected : undefined, accepted: false });
                    this.status(current ? "Responses is thinking harder…" : "", false);
                    return;
                }
                scratchpadUpdate = selected?.scratchpad;
                answer = selected?.answer;
                submit = selected?.submit;
                shortcut = selected?.shortcut;
                if (selected?.reason) {
                    const { turn, stepName } = prepared.request.input[1].content[0].data.observation;
                    explanation = { turn, step: stepName, source: "sourceName" in decision ? decision.sourceName : undefined,
                        prompt: "prompt" in decision ? decision.prompt : undefined, choice: selected.choice, reason: selected.reason };
                }
            }
            const resumeBeforePreview = waitForResume?.();
            if (resumeBeforePreview) await resumeBeforePreview;
            const preview = submit && this.previewChoice(decision, answer);
            if (preview) await preview;
            const resumeBeforeSubmit = waitForResume?.();
            if (resumeBeforeSubmit) await resumeBeforeSubmit;
            const accepted = submit?.() ?? false;
            if (accepted && usesScratchpad && api !== AIMode.Decisions && typeof scratchpadUpdate === "string") {
                this.setScratchpad(scratchpadUpdate);
            }
            if (accepted && explanation) {
                this.history.push(explanation);
                this.options.onExplanation?.(explanation);
            }
            this.options.log?.record({ type: "decisionResult", id: decision.id, seat: this.seat, api, model, exchangeId, apiAnswers, usage, answer, shortcut: shortcut ?? (skipCombat || automatic !== undefined ? plan.shortcut : undefined), accepted });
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
