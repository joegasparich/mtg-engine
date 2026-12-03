import { randomUUID } from "node:crypto";
import { GameVariant } from "@engine/Game";
import { chooseStartingDecks,deckCardIndexes } from "@engine/playtestDecks";
import { shuffleArray } from "@utility/arrayUtility";
import { AIMode,DecisionModel,defaultResponsesModel } from "~/ai/decisionModel.mjs";
import { assignBotPersonalities,type BotPersonality } from "~/ai/botPersonalities";
import { resolveCommanderDeck } from "~/decks/commanderDeck";
import { elderDragonDecks } from "~/decks/elderDragons";
import { DeckSet,deckSets,type DeckList } from "~/decks/deckCollections";
import { quickTestDeck } from "~/decks/quickTest";
import { CardSet } from "~/defs";
import { boosterSets } from "~/draft/formats";
import { CommandKind,OnlineFormat,maxOnlineDraftPacks,seatCount,TableStage,type OnlineCommand,type OnlineSeat,type OnlineSetup,type TableSnapshot } from "~/online/protocol";
import { GameDriver,type ModelBroker } from "./gameDriver.mjs";
import type { EngineSeat } from "./gameMessages.mjs";
import { DraftDriver } from "./draftDriver.mjs";

const defaultSetup: OnlineSetup = {
    format: OnlineFormat.DeckCollection, playerCount: 4, deckSet: DeckSet.AlphaBeta,
    rounds: [CardSet.Unlimited, CardSet.Unlimited, CardSet.Unlimited], botsOnly: false, botChat: true,
    aiMode: AIMode.Decisions, model: defaultResponsesModel,
};

type Visitor = {
    seat: number | null;
    left: number | null;
    connections: Set<(snapshot: TableSnapshot) => void>;
};

type Seat = { visitor?: string; name: string; commander?: string; personality?: BotPersonality };

export const seatGraceMS = 60_000;
const sessionLimit = 128;
const observerRetention = 5 * 60_000;

function validSetup(value: OnlineSetup): value is OnlineSetup {
    return !!value && Object.values(OnlineFormat).includes(value.format) && [2, 4].includes(value.playerCount)
        && Object.hasOwn(deckSets, value.deckSet)
        && (value.format !== OnlineFormat.DeckCollection || deckSets[value.deckSet].decks.length >= seatCount(value))
        && typeof value.botsOnly === "boolean"
        && typeof value.botChat === "boolean" && Object.values(AIMode).includes(value.aiMode)
        && Object.values(DecisionModel).includes(value.model) && Array.isArray(value.rounds)
        && (value.format !== OnlineFormat.Draft || value.rounds.length > 0) && value.rounds.length <= maxOnlineDraftPacks
        && value.rounds.every(set => typeof set === "string" && Object.hasOwn(boosterSets, set));
}

export class OnlineTable {
    readonly #visitors = new Map<string, Visitor>();
    #host?: string;
    #match = randomUUID();
    #version = 0;
    #setup = structuredClone(defaultSetup);
    #stage = TableStage.Seating;
    #seats = this.#emptySeats(4);
    #bots = new Set<number>();
    #draft?: DraftDriver;
    #game?: GameDriver;
    #paused = false;
    #error?: string;
    #broadcastQueued = false;

    constructor(private readonly workerEntry: URL, private readonly model: ModelBroker,
        private readonly now = Date.now) {}

    #emptySeats(count: number): Seat[] {
        return Array.from({ length: count }, () => ({ name: "Open seat" }));
    }

    #seat(id: string) {
        const visitor = this.#visitors.get(id);
        if (this.#stage !== TableStage.Seating || visitor.seat !== null) return;
        const index = this.#seats.findIndex(seat => !seat.visitor);
        if (index < 0) return;
        this.#seats[index] = { visitor: id, name: "Player " + (index + 1) };
        visitor.seat = index;
        this.#host ??= id;
    }

    #seatWaitingVisitors() {
        for (const [id, visitor] of this.#visitors) if (visitor.connections.size) this.#seat(id);
    }

    join(session?: string) {
        this.expire();
        if (session && this.#visitors.has(session)) return session;
        if (this.#visitors.size >= sessionLimit) return;
        const id = randomUUID();
        this.#visitors.set(id, { seat: null, left: this.now(), connections: new Set() });
        return id;
    }

    connect(id: string, write: (snapshot: TableSnapshot) => void) {
        this.expire();
        const visitor = this.#visitors.get(id);
        if (!visitor || visitor.connections.size >= 3) return;
        visitor.left = null;
        visitor.connections.add(write);
        this.#seat(id);
        this.#chooseHost();
        this.#publish();
        return () => {
            visitor.connections.delete(write);
            if (!visitor.connections.size) {
                visitor.left = this.now();
                if (this.#stage === TableStage.Seating && visitor.seat !== null) {
                    this.#seats[visitor.seat] = { name: "Open seat" };
                    visitor.seat = null;
                    if (id === this.#host) this.#host = undefined;
                    this.#chooseHost();
                    this.#seatWaitingVisitors();
                }
            }
            this.#publish();
        };
    }

    #chooseHost() {
        if (this.#host) return;
        for (const [id, visitor] of this.#visitors) {
            if (visitor.seat !== null && visitor.connections.size) {
                this.#host = id;
                return;
            }
        }
        if (this.#stage !== TableStage.Seating)
            this.#host = [...this.#visitors].find(([, visitor]) => visitor.connections.size)?.[0];
    }

    expire() {
        let changed = false;
        const now = this.now();
        for (const [id, visitor] of this.#visitors) {
            if (visitor.left === null || now - visitor.left < seatGraceMS) continue;
            if (id === this.#host) {
                this.#host = undefined;
                changed = true;
            }
            if (visitor.seat !== null) {
                const seat = visitor.seat;
                visitor.seat = null;
                this.#seats[seat].visitor = undefined;
                if (this.#stage === TableStage.Draft || this.#stage === TableStage.Playing) {
                    this.#bots.add(seat);
                    this.#game?.takeover(seat);
                }
                changed = true;
            }
            if (now - visitor.left >= observerRetention) this.#visitors.delete(id);
        }
        if (!changed) return;
        this.#chooseHost();
        this.#draft?.advance();
        this.#publish();
    }

    #seating(setup: OnlineSetup) {
        const reserved = this.#seats.filter(seat => seat.visitor);
        const count = seatCount(setup);
        if (!setup.botsOnly && reserved.length > count) return false;
        const { format, playerCount, deckSet, rounds, botsOnly, botChat, aiMode, model } = setup;
        this.#setup = { format, playerCount, deckSet, rounds: [...rounds], botsOnly, botChat, aiMode, model };
        this.#seats = this.#emptySeats(count);
        for (const old of reserved) this.#visitors.get(old.visitor).seat = null;
        reserved.slice(0, count).forEach((seat, i) => {
            this.#seats[i] = { ...seat, name: "Player " + (i + 1) };
            this.#visitors.get(seat.visitor).seat = i;
        });
        this.#seatWaitingVisitors();
        return true;
    }

    #start() {
        this.#bots = new Set();
        const personalities = assignBotPersonalities(this.#seats.map((_, seat) => seat));
        this.#seats.forEach((seat, i) => {
            seat.personality = personalities.get(i);
            if (this.#setup.botsOnly || !seat.visitor) {
                if (seat.visitor) this.#visitors.get(seat.visitor).seat = null;
                seat.visitor = undefined;
                seat.name = seat.personality.name;
                this.#bots.add(i);
            }
        });
        const setup = this.#setup;
        try {
            switch (setup.format) {
                case OnlineFormat.Draft:
                    this.#stage = TableStage.Draft;
                    this.#draft = new DraftDriver(setup, this.#bots, this.model, () => this.#publish(), decks => {
                        this.#draft?.close();
                        this.#draft = undefined;
                        try { this.#regularGame(decks); }
                        catch { this.#fail("Could not start the drafted game."); }
                    });
                    this.#draft.advance();
                    break;
                case OnlineFormat.Commander: {
                    const selected = new Set(this.#seats.map(seat => seat.commander).filter(Boolean));
                    const remaining = elderDragonDecks.filter(deck => !selected.has(deck.commander));
                    shuffleArray(remaining);
                    this.#startEngine(GameVariant.Commander, this.#seats.map(seat => {
                        const deck = elderDragonDecks.find(deck => deck.commander === seat.commander) ?? remaining.shift();
                        return { ...resolveCommanderDeck(deck), guidance: deck.guidance };
                    }));
                    break;
                }
                case OnlineFormat.QuickTest: this.#regularGame([quickTestDeck, quickTestDeck]); break;
                case OnlineFormat.DeckCollection: this.#regularGame(chooseStartingDecks(seatCount(setup), setup.deckSet)); break;
            }
        } catch {
            this.#fail("Could not start the match.");
        }
    }

    #regularGame(decks: readonly DeckList[]) {
        this.#startEngine(GameVariant.Regular, decks.map(deck => ({ deck: deckCardIndexes(deck), guidance: deck.guidance })));
    }

    #startEngine(variant: GameVariant, decks: readonly Pick<EngineSeat, "deck" | "commander" | "guidance">[]) {
        const seats = this.#seats.map(({ name, personality }, i) =>
            ({ name, personality, bot: this.#bots.has(i), ...decks[i] }));
        this.#stage = TableStage.Playing;
        this.#game = new GameDriver(this.workerEntry, { variant, seats, settings: this.#setup, paused: this.#paused }, this.model, () => {
            const view = this.#game?.view(null);
            if (view?.depth === 0 && view.view.isOver) this.#stage = TableStage.Finished;
            this.#publish();
        }, () => this.#fail("The game server stopped this match."));
        this.#publish();
    }

    #fail(error: string) {
        this.close();
        this.#error = error;
        this.#stage = TableStage.Failed;
        this.#publish();
    }

    #returnToMenu() {
        this.close();
        this.#stage = TableStage.Seating;
        this.#match = randomUUID();
        this.#setup = { ...this.#setup, format: OnlineFormat.DeckCollection, playerCount: 4, botsOnly: false };
        this.#seats = this.#emptySeats(4);
        this.#bots.clear();
        this.#paused = false;
        this.#error = undefined;
        for (const visitor of this.#visitors.values()) visitor.seat = null;
        // Keep the current host at the next table, even after a bots-only game.
        if (this.#host && this.#visitors.get(this.#host)?.connections.size) this.#seat(this.#host);
        else this.#host = undefined;
        this.#seatWaitingVisitors();
    }

    async command(id: string, command: OnlineCommand): Promise<string | undefined> {
        this.expire();
        const visitor = this.#visitors.get(id);
        if (!visitor?.connections.size) return "Reconnect to the table first.";
        if (command?.match !== this.#match) return "This match has changed.";
        const host = id === this.#host;
        const seat = visitor.seat;
        switch (command.kind) {
            case CommandKind.Configure:
                if (!host || this.#stage !== TableStage.Seating) break;
                if (!validSetup(command.setup)) return "Choose a valid format, deck collection, and draft packs.";
                if (!this.#seating(command.setup)) return "More people have joined than this format seats.";
                this.#publish();
                return;
            case CommandKind.Commander:
                if (seat === null || this.#stage !== TableStage.Seating || this.#setup.format !== OnlineFormat.Commander) break;
                if (command.commander && (!elderDragonDecks.some(deck => deck.commander === command.commander)
                    || this.#seats.some((other, index) => index !== seat && other.commander === command.commander)))
                    return "This commander is unavailable.";
                this.#seats[seat].commander = command.commander || undefined;
                this.#publish();
                return;
            case CommandKind.Start:
                if (!host || this.#stage !== TableStage.Seating) break;
                this.#start();
                this.#publish();
                return;
            case CommandKind.Pick:
            case CommandKind.Review:
            case CommandKind.Deck: {
                if (seat === null || this.#stage !== TableStage.Draft) break;
                const valid = command.kind === CommandKind.Pick ? this.#draft.pick(seat, command.window, command.id)
                    : command.kind === CommandKind.Review ? this.#draft.review(seat, command.window)
                        : this.#draft.deck(seat, command.window, command.deck);
                return valid ? undefined : "That draft choice is no longer available or is invalid.";
            }
            case CommandKind.Priority:
            case CommandKind.Decide:
            case CommandKind.Throw:
                if (seat === null || this.#stage !== TableStage.Playing) break;
                return await this.#game.answer(seat, command) ? undefined : "That decision is no longer available or the answer is invalid.";
            case CommandKind.Pause:
                if (!host || !this.#setup.botsOnly || typeof command.paused !== "boolean"
                    || ![TableStage.Draft, TableStage.Playing].includes(this.#stage)) break;
                this.#paused = command.paused;
                this.#game?.pause(this.#paused);
                this.#draft?.pause(this.#paused);
                this.#publish();
                return;
            case CommandKind.Retry:
                if (!host || ![TableStage.Draft, TableStage.Playing].includes(this.#stage)) break;
                this.#game?.retry();
                this.#draft?.retry();
                return;
            case CommandKind.End:
            case CommandKind.Next: {
                const available = command.kind === CommandKind.End ? this.#stage === TableStage.Playing
                    : this.#stage === TableStage.Finished || this.#stage === TableStage.Failed;
                if (!host || !available) break;
                this.#returnToMenu();
                this.#publish();
                return;
            }
        }
        return "This action is unavailable to you.";
    }

    snapshot(id: string): TableSnapshot {
        const seat = this.#visitors.get(id)?.seat ?? null;
        const seats = this.#seats.map(({ name, visitor, commander }, index): OnlineSeat =>
            ({ name, commander, bot: this.#bots.has(index), connected: !!this.#visitors.get(visitor)?.connections.size }));
        return { match: this.#match, version: this.#version, stage: this.#stage, setup: this.#setup, host: id === this.#host,
            seat, seats, game: this.#game?.view(seat), draft: this.#draft?.view(seat), paused: this.#paused,
            botError: this.#draft?.error ?? this.#game?.view(null)?.botError, error: this.#error };
    }

    #publish() {
        if (this.#broadcastQueued) return;
        this.#broadcastQueued = true;
        queueMicrotask(() => {
            this.#broadcastQueued = false;
            this.#version++;
            for (const [id, visitor] of this.#visitors) {
                if (!visitor.connections.size) continue;
                const snapshot = this.snapshot(id);
                for (const write of visitor.connections) write(snapshot);
            }
        });
    }

    close() {
        this.#game?.close();
        this.#draft?.close();
        this.#game = this.#draft = undefined;
    }
}
