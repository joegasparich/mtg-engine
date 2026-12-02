import { generateBooster,type BoosterCard } from "./boosters";
import { draftSeatCount,type BoosterSet } from "./formats";

export enum DraftPhase {
    Picking,
    Review,
    DeckBuilding,
}

export enum PassDirection {
    Left = "left",
    Right = "right",
}

export type DraftCard = BoosterCard & { readonly id: number };

export class Draft {
    readonly #rounds: readonly BoosterSet[];
    readonly #booster: (set: BoosterSet) => readonly BoosterCard[];
    readonly #pools = Array.from({ length: draftSeatCount }, (): DraftCard[] => []);
    #packs: DraftCard[][];
    #latestId = 0;
    #round = 0;
    #pick = 1;
    #phase = DraftPhase.Picking;
    readonly #locked = new Set<number>();

    constructor(rounds: readonly BoosterSet[], booster = generateBooster) {
        if (!rounds.length) throw new Error("A draft needs at least one pack round.");
        this.#rounds = [...rounds];
        this.#booster = booster;
        this.#packs = this.#openPacks();
    }

    #openPacks() {
        const packs = Array.from({ length: draftSeatCount }, () => this.#booster(this.set)
            .map(card => ({ ...card, id: ++this.#latestId })));
        if (!packs[0].length || packs.some(pack => pack.length !== packs[0].length))
            throw new Error("Each draft seat needs a booster of the same size.");
        return packs;
    }

    get phase() { return this.#phase; }
    get set() { return this.#rounds[this.#round]; }
    get round() { return this.#round + 1; }
    get roundCount() { return this.#rounds.length; }
    get pickNumber() { return this.#pick; }
    get direction() { return this.#round % 2 === 0 ? PassDirection.Left : PassDirection.Right; }

    publicSeats() {
        return this.#pools.map((pool, seat) => ({ picks: pool.length, ready: this.#locked.has(seat) }));
    }

    view(seat: number) {
        if (!Number.isInteger(seat) || seat < 0 || seat >= draftSeatCount) throw new Error("Unknown draft seat.");
        return {
            pack: this.#phase === DraftPhase.Picking && !this.#locked.has(seat) ? [...this.#packs[seat]] : [],
            pool: [...this.#pools[seat]],
        };
    }

    // MTR 7.7. Lock one pick per seat, then pass unopened information to the next seat.
    pick(seat: number, id: number) {
        if (this.#phase !== DraftPhase.Picking || this.#locked.has(seat)
            || !Number.isInteger(seat) || seat < 0 || seat >= draftSeatCount) return false;
        const index = this.#packs[seat].findIndex(card => card.id === id);
        if (index < 0) return false;
        this.#pools[seat].push(...this.#packs[seat].splice(index, 1));
        this.#locked.add(seat);
        if (this.#locked.size < draftSeatCount) return true;
        this.#locked.clear();
        if (!this.#packs[0].length) {
            this.#phase = this.round === this.roundCount ? DraftPhase.DeckBuilding : DraftPhase.Review;
        } else {
            const delta = this.direction === PassDirection.Left ? 1 : -1;
            this.#packs = this.#packs.map((_, seat, packs) => packs[(seat - delta + draftSeatCount) % draftSeatCount]);
            this.#pick++;
        }
        return true;
    }

    openNextPack() {
        if (this.#phase !== DraftPhase.Review) return false;
        this.#round++;
        this.#pick = 1;
        this.#packs = this.#openPacks();
        this.#phase = DraftPhase.Picking;
        return true;
    }
}
