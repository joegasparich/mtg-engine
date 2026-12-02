import { Draft,DraftPhase } from "~/draft/draft";
import { basicLands,buildDraftDeck,draftDeckSize,type DraftDeck } from "~/draft/deck";
import type { DeckList } from "~/decks/deckCollections";
import type { DraftSnapshot,OnlineSetup } from "~/online/protocol";
import { DraftAI } from "~/ai/draftAI";
import { ModelRoute } from "../modelService.mjs";
import type { ModelBroker } from "./gameDriver.mjs";

const guidance = "Play to the board early and hold removal for threats you cannot race or block.";

export class DraftDriver {
    readonly #draft: Draft;
    readonly #ai: DraftAI;
    readonly #decks = new Map<number, DeckList>();
    readonly #ready = new Set<number>();
    readonly #pending = new Set<number>();
    readonly #failures = new Map<number, string>();
    readonly #abort = new AbortController();
    #completed = false;
    #paused = false;
    #resume?: () => void;

    constructor(setup: OnlineSetup, private readonly bots: Set<number>, model: ModelBroker,
        private readonly changed: () => void, private readonly complete: (decks: DeckList[]) => void) {
        this.#draft = new Draft(setup.rounds);
        this.#ai = new DraftAI(() => setup.model, () => {}, async request => {
            const response = await model(ModelRoute.Draft, request, this.#abort.signal) as { answer: unknown };
            return response.answer;
        }, false);
    }

    get error() { return this.#failures.values().next().value; }
    get #window() {
        const draft = this.#draft;
        return [draft.phase, draft.round, draft.pickNumber].join("/");
    }

    view(seat: number | null): DraftSnapshot {
        const draft = this.#draft;
        const seats = draft.publicSeats().map(({ picks, ready }, i) => ({
            picks, ready: draft.phase === DraftPhase.Picking ? ready
                : draft.phase === DraftPhase.Review ? this.#ready.has(i) || this.bots.has(i)
                    : this.#decks.has(i),
        }));
        return { window: this.#window, phase: draft.phase, round: draft.round, roundCount: draft.roundCount,
            set: draft.set, pick: draft.pickNumber, direction: draft.direction, seats,
            privateView: seat === null ? undefined : { ...draft.view(seat), ready: seats[seat].ready } };
    }

    pick(seat: number, window: string, id: number) {
        if (window !== this.#window || !Number.isSafeInteger(id) || !this.#draft.pick(seat, id)) return false;
        this.advance();
        return true;
    }

    review(seat: number, window: string) {
        if (window !== this.#window || this.#draft.phase !== DraftPhase.Review || this.#ready.has(seat)) return false;
        this.#ready.add(seat);
        this.advance();
        return true;
    }

    deck(seat: number, window: string, value: DraftDeck) {
        if (window !== this.#window || this.#draft.phase !== DraftPhase.DeckBuilding || this.#decks.has(seat)
            || !value || !Array.isArray(value.cards) || !value.cards.every(Number.isSafeInteger)
            || !value.lands || typeof value.lands !== "object" || Array.isArray(value.lands)
            || Object.entries(value.lands).some(([land, count]) => !basicLands.some(basic => basic === land)
                || !Number.isSafeInteger(count) || count < 0 || count > 250)
            || draftDeckSize(value) > 250) return false;
        const deck = buildDraftDeck(this.#draft.view(seat).pool, value, guidance);
        if (!deck) return false;
        this.#decks.set(seat, deck.main);
        this.advance();
        return true;
    }

    #driveBot(seat: number, window: string) {
        const draft = this.#draft;
        const picking = draft.phase === DraftPhase.Picking;
        const action = async () => {
            if (picking) {
                const id = await this.#ai.pick(draft, seat);
                await this.#wait();
                if (window === this.#window && !this.#abort.signal.aborted) draft.pick(seat, id);
            } else {
                const deck = await this.#ai.build(draft.view(seat).pool, seat);
                await this.#wait();
                if (window === this.#window && !this.#abort.signal.aborted) this.#decks.set(seat, deck);
            }
        };
        this.#pending.add(seat);
        void action().catch(error => {
            if (!this.#abort.signal.aborted)
                this.#failures.set(seat, error instanceof Error ? error.message : "A draft bot could not complete its choice.");
        }).finally(() => {
            this.#pending.delete(seat);
            this.advance();
        });
    }

    async #wait() {
        while (this.#paused && !this.#abort.signal.aborted)
            await new Promise<void>(resolve => {
                const previous = this.#resume;
                this.#resume = () => { previous?.(); resolve(); };
            });
    }

    pause(paused: boolean) {
        this.#paused = paused;
        if (!paused) { this.#resume?.(); this.#resume = undefined; this.advance(); }
    }

    retry() {
        this.#failures.clear();
        this.advance();
    }

    advance() {
        if (this.#completed || this.#abort.signal.aborted) return;
        const draft = this.#draft;
        if (draft.phase === DraftPhase.Review && this.view(null).seats.every(seat => seat.ready) && !this.#paused) {
            draft.openNextPack();
            this.#ready.clear();
        }
        if (this.#decks.size === draft.publicSeats().length) {
            this.#completed = true;
            this.complete(draft.publicSeats().map((_, seat) => this.#decks.get(seat)));
            return;
        }
        this.changed();
        if (this.#paused || this.error || draft.phase === DraftPhase.Review) return;
        const window = this.#window;
        for (const seat of this.bots)
            if (!(this.#pending.has(seat) || this.#decks.has(seat))
                && (draft.phase === DraftPhase.DeckBuilding || draft.view(seat).pack.length)) this.#driveBot(seat, window);
    }

    close() {
        this.#abort.abort();
        this.#resume?.();
    }
}
