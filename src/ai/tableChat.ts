import { CombatManager } from "@engine/CombatManager";
import { game as liveGame } from "@engine/Game";
import type Game from "@engine/Game";
import { ActionKind,DecisionKind,type PlayerDecision } from "@engine/PlayerDecision";
import { publicAction } from "@engine/PlayerObservation";
import { Step,StepIndex } from "@engine/Step";
import { PlayerAction_ActivateAbility } from "@engine/actions/PlayerAction_ActivateAbility";
import { PlayerAction_PlayCard } from "@engine/actions/PlayerAction_PlayCard";
import playerActionManager from "@engine/actions/PlayerActionManager";
import { GameRecordType } from "@engine/events/GameRecord";
import gameEventManager from "@engine/events/GameEventManager";
import { CardType } from "~/defs";
import type { BotPersonality } from "./botPersonalities";
import { DecisionModel } from "./decisionModel.mjs";
import type { DecisionUsage } from "./decisionUsage";
import type { PlaytestLog } from "./playtestLog";
import { parseTableChatDraft,TableChatWindow,type TableChatContext,type TableChatDraft,type TableChatMessage,type TableChatPublicPlay } from "./tableChatProtocol.mjs";

const exchangeTimeoutMs = 40_000;
const negotiationLineLimit = 6;
const banterIntervalMs = 90_000;
const recentMessageLimit = 12;
const rememberedExchangeLimit = 8;
const publicPlayLimit = 24;

function publicBoard(view: ReturnType<Game["observe"]>) {
    const card = ({ id, name, controller, rules, targets }: typeof view.stack[number]) => ({ id, name, controller, rules, targets });
    const stackCard = (object: typeof view.stack[number]) => ({
        ...card(object), chosenX: "chosenX" in object ? object.chosenX : undefined,
        chosenMode: "chosenMode" in object ? object.chosenMode : undefined,
    });
    return {
        turn: view.turn, step: view.stepName, turnPlayer: view.turnPlayer, priorityPlayer: view.priorityPlayer,
        players: view.players.map(({ id, name, life, lossReason, handSize, manaPool, battlefield, graveyard }) => ({
            id, name, life, eliminated: lossReason !== undefined, handSize, manaPool,
            battlefield: battlefield.map(object => ({
                ...card(object), types: object.types, tapped: object.tapped, power: object.power, toughness: object.toughness,
                damage: object.damage, counters: object.counters, attachedTo: object.attachedTo,
            })),
            graveyard: graveyard.map(object => object.name),
        })),
        stack: view.stack.map(stackCard), resolving: view.resolving && stackCard(view.resolving),
        attackers: view.attackers, blocks: view.blocks, recentActions: view.recentPublicActions.slice(-8),
    };
}

function privateView(view: ReturnType<Game["observe"]>) {
    return {
        hand: view.players[view.viewer].hand,
        lookingAt: view.lookingAt,
        inspectedCards: view.players.flatMap(player => player.battlefield.flatMap(({ id, inspectedName }) =>
            inspectedName ? [{ id, name: inspectedName }] : [])),
    };
}

type ActionDecision = Extract<PlayerDecision, { kind: DecisionKind.Actions }>;
type Opportunity = { kind: Exclude<TableChatWindow, TableChatWindow.Banter>; key: number; firstSpeaker: number };

export type TableChatRequest = {
    model: DecisionModel;
    window: TableChatWindow;
    speaker: { seat: number } & BotPersonality;
    recipients: readonly number[];
    board: ReturnType<typeof publicBoard>;
    privateView: ReturnType<typeof privateView>;
    context: TableChatContext;
    decisionSeat?: number;
    decision?: ActionDecision;
    replyTo?: TableChatMessage;
};

type Send = (request: TableChatRequest, signal: AbortSignal) => Promise<TableChatDraft & { usage?: DecisionUsage }>;

type Exchange = {
    id: number;
    window: TableChatWindow;
    decision?: ActionDecision;
    isCurrent: () => boolean;
    deadline: number;
    controller: AbortController;
    stopped: Promise<undefined>;
    messages: TableChatMessage[];
};

enum ExchangeEnd {
    Finished = "finished",
    Timeout = "timeout",
    Stale = "stale",
    Superseded = "superseded",
    Error = "error",
}

async function requestTableChat(request: TableChatRequest, signal: AbortSignal) {
    const response = await fetch(`${import.meta.env.BASE_URL}api/table-chat`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request), signal,
    });
    if (!response.ok) throw new Error(`Table chat request failed (HTTP ${response.status}).`);
    return response.json();
}

export class TableChat {
    private readonly recent: TableChatMessage[] = [];
    private readonly remembered = new Map<number, TableChatMessage[]>();
    private readonly publicPlays: TableChatPublicPlay[] = [];
    private readonly negotiationRevision = new Map<number, number>();
    private readonly stackWindows = new Set<number>();
    private combatWindow?: number;
    private prePlayTurn?: number;
    private exchange?: Exchange;
    private lastNegotiation?: Exchange;
    private nextExchangeId = 0;
    private nextMessageId = 0;
    private nextBanterAt = performance.now() + banterIntervalMs;
    private nextBanterSpeaker = 0;
    private lastBanterTurn = -Infinity;

    constructor(private readonly game: Game, private readonly personalities: ReadonlyMap<number, BotPersonality>,
        private readonly options: {
            getModel?: () => DecisionModel;
            onMessage?: (message: TableChatMessage) => void;
            recordUsage?: (usage: DecisionUsage | undefined, model: DecisionModel) => void;
            log?: Pick<PlaytestLog, "record">;
        } = {}, private readonly send: Send = requestTableChat) {
        gameEventManager.records.onBatch(records => {
            if (this.game !== liveGame) return;
            const time = { turn: this.game.turnNumber, step: Step.toString(this.game.currentStepIndex) };
            const attacks = new Map<number, { attacker: number; defender: number; creatures: string[] }>();
            for (const record of records) {
                if (record.type === GameRecordType.Attacks) {
                    const attacker = record.attacker.controller?.id;
                    if (attacker === undefined) continue;
                    const defender = record.defender.id;
                    const group = attacks.get(defender) ?? { attacker, defender, creatures: [] };
                    group.creatures.push(record.attacker.displayName);
                    attacks.set(defender, group);
                } else if (record.type === GameRecordType.SpellCast
                    || (record.type === GameRecordType.AbilityActivated && !record.ability.def.isManaAbility)) {
                    const action = publicAction(record);
                    if (action) this.publicPlays.push({ ...time, action });
                }
            }
            for (const group of attacks.values()) this.publicPlays.push({ ...time, ...group });
            if (this.publicPlays.length > publicPlayLimit)
                this.publicPlays.splice(0, this.publicPlays.length - publicPlayLimit);
        });
    }

    contextFor(seat: number, decisionId?: number): TableChatContext {
        const exchange = this.lastNegotiation?.decision.id === decisionId ? this.lastNegotiation : undefined;
        return this.context(seat, exchange);
    }

    revisionFor(seat: number) {
        return this.negotiationRevision.get(seat) ?? 0;
    }

    exchangeFor(decisionId: number) {
        return this.lastNegotiation?.decision.id === decisionId ? this.lastNegotiation.id : undefined;
    }

    beforeDecision(decision: PlayerDecision): Promise<void> | undefined {
        if (decision.kind !== DecisionKind.Actions || !this.canSpeak(decision.chooser)
            || !this.liveSeats().some(seat => seat !== decision.chooser)) return;
        const opportunity = this.opportunityFor(decision);
        if (!opportunity) return;
        if (opportunity.kind === TableChatWindow.Combat) this.combatWindow = opportunity.key;
        else if (opportunity.kind === TableChatWindow.StackResponse) this.stackWindows.add(opportunity.key);
        else this.prePlayTurn = opportunity.key;
        this.exchange?.controller.abort(ExchangeEnd.Superseded);
        const exchange = this.startExchange(opportunity.kind, () => this.canSpeak(decision.chooser)
            && this.game.currentDecision(decision.chooser)?.id === decision.id, decision);
        this.lastNegotiation = exchange;
        return this.run(exchange, opportunity.firstSpeaker);
    }

    tick() {
        if (this.exchange) {
            this.isCurrent(this.exchange);
            return;
        }
        if (!this.game.options || !this.isLive() || this.game.currentStepIndex <= StepIndex.OpeningHand
            || performance.now() < this.nextBanterAt || this.game.turnNumber - this.lastBanterTurn < 3) return;

        const seats = [...this.personalities.keys()];
        const speaker = Array.from({ length: seats.length }, (_, offset) => seats[(this.nextBanterSpeaker + offset) % seats.length])
            .find(seat => this.canSpeak(seat));
        if (speaker === undefined || !this.liveSeats().some(seat => seat !== speaker)) return;
        this.nextBanterSpeaker = (seats.indexOf(speaker) + 1) % seats.length;
        const turn = this.lastBanterTurn = this.game.turnNumber;
        const exchange = this.startExchange(TableChatWindow.Banter, () => this.isLive() && this.game.turnNumber === turn);
        void this.run(exchange, speaker);
    }

    private opportunityFor(decision: ActionDecision): Opportunity | undefined {
        const actor = this.game.players[decision.chooser];
        if (this.game.declarationPlayer) {
            if (this.game.currentStepIndex !== StepIndex.DeclareAttackers || this.combatWindow === CombatManager.combatNumber) return;
            // CR 508.1: Attack destinations remain open until the declaration is confirmed.
            const defender = decision.options.filter(option => option.kind === ActionKind.Attack && this.canSpeak(option.target))
                .map(option => this.game.players[option.target])
                .sort((a, b) => a.life - b.life || a.id - b.id)[0];
            if (defender) return { kind: TableChatWindow.Combat, key: CombatManager.combatNumber, firstSpeaker: defender.id };
            return;
        }

        if (!decision.options.some(option => option.kind === ActionKind.Pass)) return;
        const top = this.game.stack.objects.at(-1);
        if (top ? this.stackWindows.has(top.id) : this.prePlayTurn === this.game.turnNumber) return;
        if (!decision.options.some(option => option.kind === ActionKind.Play || option.kind === ActionKind.Activate
            || option.kind === ActionKind.Special)) return;

        const actions = [...playerActionManager.getAvailableActions(actor, true).values()].flat();
        const hasNonmanaAbility = actions.some(action => action instanceof PlayerAction_ActivateAbility)
            || this.game.getSpecialActions(actor).some(action => !action.ability.def.isManaAbility);
        // CR 117.1a–b: A response needs a legal spell or activation while this player has priority.
        if (top) {
            if (hasNonmanaAbility || actions.some(action => action instanceof PlayerAction_PlayCard && !action.object.hasType(CardType.Land)))
                return { kind: TableChatWindow.StackResponse, key: top.id, firstSpeaker: actor.id };
            return;
        }

        // CR 601.2c, 602.2b: Negotiate before the caster or activator announces a target.
        const hasTargetedSpell = actions.some(action => {
            if (!(action instanceof PlayerAction_PlayCard) || action.object.hasType(CardType.Land)) return false;
            const card = action.object;
            return card.def.spellModes
                ? card.def.spellModes.some((_, mode) => card.getSpellTargeter(mode) && card.canChooseSpellMode(mode))
                : !!card.getSpellTargeter();
        });
        if (hasNonmanaAbility || hasTargetedSpell)
            return { kind: TableChatWindow.BeforePlay, key: this.game.turnNumber, firstSpeaker: actor.id };
    }

    private startExchange(window: TableChatWindow, isCurrent: Exchange["isCurrent"], decision?: ActionDecision) {
        const controller = new AbortController();
        const stopped = new Promise<undefined>(resolve => controller.signal.addEventListener("abort", () => resolve(undefined), { once: true }));
        const exchange: Exchange = {
            id: ++this.nextExchangeId, window, decision, isCurrent, deadline: performance.now() + exchangeTimeoutMs,
            controller, stopped, messages: [],
        };
        this.exchange = exchange;
        return exchange;
    }

    private async run(exchange: Exchange, firstSpeaker: number) {
        const { id, window, decision, controller, messages } = exchange;
        this.options.log?.record({ type: "tableChatExchangeStarted", exchangeId: id, window, decisionId: decision?.id, firstSpeaker });
        const timeout = setTimeout(() => controller.abort(ExchangeEnd.Timeout), exchangeTimeoutMs);
        try {
            let line = await this.speak(exchange, firstSpeaker);
            if (window === TableChatWindow.Combat && !line && firstSpeaker !== decision.chooser && this.isCurrent(exchange))
                line = await this.speak(exchange, decision.chooser);
            if (window === TableChatWindow.Banter) {
                if (!line || !this.isCurrent(exchange)) return;
                const { message } = line;
                const other = message.recipient ?? this.nextBanterListener(firstSpeaker);
                if (other !== undefined) await this.speak(exchange, other, message);
                return;
            }
            while (line?.wantsReply && messages.length < negotiationLineLimit && this.isCurrent(exchange))
                line = await this.speak(exchange, line.message.recipient, line.message);
        } catch (error) {
            if (controller.signal.aborted) return;
            controller.abort(ExchangeEnd.Error);
            this.options.log?.record({ type: "tableChatError", exchangeId: id, window,
                message: error instanceof Error ? error.message : "Table chat request failed." });
        } finally {
            clearTimeout(timeout);
            const reason = controller.signal.reason ?? ExchangeEnd.Finished;
            this.options.log?.record({ type: "tableChatExchangeEnded", exchangeId: id, window, decisionId: decision?.id,
                reason, messageCount: messages.length });
            if (this.exchange === exchange) this.exchange = undefined;
        }
    }

    private async speak(exchange: Exchange, seat: number, replyTo?: TableChatMessage) {
        if (!this.isCurrent(exchange) || !this.canSpeak(seat)) return;
        const { window, decision, controller } = exchange;
        const recipients = this.liveSeats().filter(other => other !== seat
            && (window !== TableChatWindow.Banter || !replyTo || other === replyTo.seat));
        if (!recipients.length) return;
        const model = this.options.getModel?.() ?? DecisionModel.Sol;
        const personality = this.personalities.get(seat);
        const view = this.game.observe(seat);
        const result = await Promise.race([this.send({
            model, window, speaker: { seat, ...personality }, recipients, board: publicBoard(view), privateView: privateView(view),
            context: this.context(seat, exchange), decisionSeat: decision?.chooser,
            decision: decision?.chooser === seat ? decision : undefined, replyTo,
        }, controller.signal), exchange.stopped]);
        if (!result || !this.isCurrent(exchange) || !this.canSpeak(seat)) return;
        this.options.recordUsage?.(result.usage, model);
        const draft = parseTableChatDraft(result, recipients, window === TableChatWindow.Banter && !replyTo);
        if (!draft) throw new Error("Invalid table chat reply.");
        if (draft.text === null || (draft.recipient !== null && !this.canSpeak(draft.recipient))) return;

        const message: TableChatMessage = {
            id: ++this.nextMessageId, seat, name: personality.name, recipient: draft.recipient,
            replyTo: replyTo?.id, text: draft.text, turn: view.turn, step: view.stepName,
        };
        exchange.messages.push(message);
        this.recent.push(message);
        if (this.recent.length > recentMessageLimit) this.recent.shift();
        if (decision) {
            for (const participant of [decision.chooser, seat, message.recipient]) this.negotiationRevision.set(participant, message.id);
            if (draft.remember) this.remembered.set(exchange.id, exchange.messages);
        }
        this.nextBanterAt = performance.now() + banterIntervalMs;
        this.options.log?.record({ type: "tableChat", exchangeId: exchange.id, message, window, model, usage: result.usage });
        this.options.onMessage?.(message);
        return { message, wantsReply: draft.wantsReply };
    }

    private context(seat: number, current?: Exchange): TableChatContext {
        const involves = (messages: TableChatMessage[]) => messages.some(message => message.seat === seat || message.recipient === seat);
        const remembered = [...this.remembered.entries()].filter(([id]) => id !== current?.id)
            .sort(([a, first], [b, second]) => Number(involves(second)) - Number(involves(first)) || b - a)
            .slice(0, rememberedExchangeLimit).map(([, messages]) => messages.slice());
        return { recent: this.recent.slice(), exchange: current?.messages.slice(), remembered, publicPlays: this.publicPlays.slice() };
    }

    private nextBanterListener(speaker: number) {
        const seats = this.liveSeats();
        return seats[(seats.indexOf(speaker) + 1) % seats.length];
    }

    private isCurrent(exchange: Exchange) {
        if (exchange.controller.signal.aborted) return false;
        if (performance.now() >= exchange.deadline) exchange.controller.abort(ExchangeEnd.Timeout);
        else if (!exchange.isCurrent()) exchange.controller.abort(ExchangeEnd.Stale);
        return !exchange.controller.signal.aborted;
    }

    private isLive() {
        return this.game === liveGame && !this.game.isOver;
    }

    private canSpeak(seat: number) {
        const player = this.game.players[seat];
        return this.isLive() && !!player && player.lossReason === undefined && this.personalities.has(seat);
    }

    private liveSeats() {
        return [...this.personalities.keys()].filter(seat => this.canSpeak(seat));
    }
}
