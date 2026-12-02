import { game as liveGame } from "@engine/Game";
import type Game from "@engine/Game";
import gameEventManager from "@engine/events/GameEventManager";
import type { GameRecord } from "@engine/events/GameRecord";
import type { BotPersonality } from "./botPersonalities";
import { DecisionModel } from "./decisionModel.mjs";
import type { DecisionUsage } from "./decisionUsage";
import type { PlaytestLog } from "./playtestLog";
import { isDealMessage,TableChatAction,TableChatMessageKind,tableChatMessageKinds,tableChatMessageLimit,type TableChatDraft,type TableChatMessage } from "./tableChatProtocol.mjs";
import { tableChatPlays,type TableChatPlay } from "./tableChatPlays";

const banterIntervalMs = 90_000;
const playCommentIntervalMs = 12_000;

function publicBoard(view: ReturnType<Game["observe"]>) {
    const card = ({ id, name, controller, rules, targets }: typeof view.stack[number]) => ({ id, name, controller, rules, targets });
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
        stack: view.stack.map(card), resolving: view.resolving && card(view.resolving),
        attackers: view.attackers, blocks: view.blocks, recentActions: view.recentPublicActions.slice(-8),
    };
}

type ChatContext = { invitation?: TableChatMessage; play?: TableChatPlay };

export type TableChatRequest = ChatContext & {
    model: DecisionModel;
    action: TableChatAction;
    speaker: { seat: number } & BotPersonality;
    board: ReturnType<typeof publicBoard>;
    messages: readonly TableChatMessage[];
};

type Send = (request: TableChatRequest) => Promise<TableChatDraft & { usage?: DecisionUsage }>;
type PlayCommentAction = TableChatAction.BigPlay | TableChatAction.OpponentPlay;

async function requestTableChat(request: TableChatRequest) {
    const response = await fetch(`${import.meta.env.BASE_URL}api/table-chat`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request),
        signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`Table chat request failed (HTTP ${response.status}).`);
    return response.json();
}

export class TableChat {
    private readonly messages: TableChatMessage[] = [];
    private readonly posting = new Set<number>();
    private readonly playCommentWindows: Record<PlayCommentAction, Map<number, { availableAt: number }>> = {
        [TableChatAction.BigPlay]: new Map(),
        [TableChatAction.OpponentPlay]: new Map(),
    };
    private nextBanterAt = performance.now() + banterIntervalMs;
    private nextSpeaker = 0;
    private commentDraft?: { seat: number; invited: boolean };
    private queuedInvitation?: TableChatMessage;

    constructor(private readonly game: Game, private readonly personalities: ReadonlyMap<number, BotPersonality>,
        private readonly options: {
            getModel?: () => DecisionModel;
            onMessage?: (message: TableChatMessage) => void;
            recordUsage?: (usage: DecisionUsage | undefined, model: DecisionModel) => void;
            log?: PlaytestLog;
        } = {}, private readonly send: Send = requestTableChat) {
        gameEventManager.records.onBatch(records => this.commentOnPlays(records));
    }

    recentMessages() {
        return this.messages.slice(-12);
    }

    recentDeals() {
        return this.messages.filter(isDealMessage).slice(-12);
    }

    tick() {
        if (this.game === liveGame && this.game.options && !this.game.isOver && !this.commentDraft
            && performance.now() >= this.nextBanterAt) void this.offerComment();
    }

    async post(seat: number, action: TableChatAction.Post | TableChatAction.PostAndWait, isCurrent: () => boolean) {
        if (!this.canSpeak(seat) || !isCurrent()) return;
        if (this.commentDraft?.seat === seat) this.commentDraft = undefined;
        this.posting.add(seat);
        try {
            const message = await this.generate(seat, action, isCurrent);
            if (message?.kind === TableChatMessageKind.Deal) this.queuedInvitation = message;
            return message;
        } finally {
            this.posting.delete(seat);
            this.offerConversation();
        }
    }

    private offerConversation() {
        if (this.commentDraft?.invited || !this.queuedInvitation) return;
        const invitation = this.queuedInvitation;
        this.queuedInvitation = undefined;
        void this.offerComment(invitation);
    }

    private async offerComment(invitation?: TableChatMessage) {
        const seats = [...this.personalities.keys()];
        const ordered = seats.slice(this.nextSpeaker).concat(seats.slice(0, this.nextSpeaker));
        const available = ordered.filter(seat => this.canSpeak(seat) && seat !== invitation?.seat && !this.posting.has(seat));
        const addressed = invitation?.text.toLowerCase().split(/[^\p{L}\p{N}]+/u)
            .map(word => seats.find(seat => seat !== invitation.seat && this.personalities.get(seat).name.toLowerCase() === word))
            .find(seat => seat !== undefined);
        const seat = addressed ?? available[0];
        if (!available.includes(seat)) return;

        // A deliberate message gives one other bot a chance to join the conversation.
        const draft = { seat, invited: !!invitation };
        this.commentDraft = draft;
        this.nextSpeaker = (seats.indexOf(seat) + 1) % seats.length;
        this.nextBanterAt = performance.now() + banterIntervalMs;
        const messageCount = this.messages.length;
        const action = invitation ? TableChatAction.OptionalPost : TableChatAction.Banter;
        try {
            await this.generate(seat, action, () =>
                this.commentDraft === draft && (draft.invited || this.messages.length === messageCount), { invitation });
        } finally {
            if (this.commentDraft === draft) {
                this.commentDraft = undefined;
                this.offerConversation();
            }
        }
    }

    private commentOnPlays(records: readonly GameRecord[]) {
        for (const play of tableChatPlays(records)) {
            void this.commentOnPlay(play.actor, TableChatAction.BigPlay, play);
            const opponents = play.tableWide ? this.personalities.keys() : play.affectedSeats;
            for (const seat of opponents) {
                if (seat !== play.actor) void this.commentOnPlay(seat, TableChatAction.OpponentPlay, play);
            }
        }
    }

    private async commentOnPlay(seat: number, action: PlayCommentAction, play: TableChatPlay) {
        if (!this.canSpeak(seat)) return;
        const windows = this.playCommentWindows[action];
        if (!play.tableWide && (this.posting.has(seat) || performance.now() < (windows.get(seat)?.availableAt ?? 0))) return;
        // A table-wide play can supersede an earlier draft so every bot has a chance to weigh in.
        const window = { availableAt: Infinity };
        windows.set(seat, window);
        try {
            await this.generate(seat, action, () => windows.get(seat) === window, { play });
        } finally {
            window.availableAt = performance.now() + playCommentIntervalMs;
        }
    }

    private canSpeak(seat: number) {
        const player = this.game.players[seat];
        return this.game === liveGame && !this.game.isOver && !!player && player.lossReason === undefined && this.personalities.has(seat);
    }

    private async generate(seat: number, action: TableChatAction, isCurrent: () => boolean, context: ChatContext = {}) {
        if (!this.canSpeak(seat) || !isCurrent()) return;
        const model = this.options.getModel?.() ?? DecisionModel.Sol;
        const personality = this.personalities.get(seat);
        try {
            const { message, kind, usage } = await this.send({
                model, action, speaker: { seat, ...personality },
                board: publicBoard(this.game.observe(seat)), messages: this.recentDeals(),
                ...context,
            });
            this.options.recordUsage?.(usage, model);
            if (!this.canSpeak(seat) || !isCurrent() || typeof message !== "string" || !tableChatMessageKinds(action).includes(kind)) return;
            const text = message.trim().replace(/\s+/g, " ").slice(0, tableChatMessageLimit);
            if (!text || this.recentMessages().some(previous => previous.seat === seat && previous.text.toLowerCase() === text.toLowerCase())) return;
            const entry = { id: this.messages.length + 1, seat, name: personality.name, text, kind };
            this.messages.push(entry);
            this.nextBanterAt = performance.now() + banterIntervalMs;
            this.options.log?.record({ type: "tableChat", message: entry, action, model, usage });
            this.options.onMessage?.(entry);
            return entry;
        } catch (error) {
            this.options.log?.record({ type: "tableChatError", seat, action,
                message: error instanceof Error ? error.message : "Table chat request failed." });
        }
    }
}
