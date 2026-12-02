import { BasicLandType,CardSet,CardType } from "~/defs";
import { cardData } from "~/index";
import { generateBooster,PrintSheet } from "./boosters";
import { buildDraftDeck,draftDeckSize } from "./deck";
import { Draft,DraftPhase,PassDirection } from "./draft";
import { DraftFormat,draftFormats,draftSeatCount } from "./formats";
import { localPick,suggestDraftDeck } from "./localDraft";

const set = CardSet.Antiquities;
const catalogue = cardData.filter(card => card.printing?.set === set);

test("Antiquities packs sample six common-sheet and two uncommon-sheet positions", () => {
    const pack = generateBooster(set, () => 0);
    expect(pack.map(card => card.sheet)).toEqual([
        ...Array<PrintSheet>(6).fill(PrintSheet.Common),
        ...Array<PrintSheet>(2).fill(PrintSheet.Uncommon),
    ]);
    expect(pack.every(card => card.set === set && card.definition.printing?.set === set)).toBe(true);
});

test("Antiquities sheet weights combine variants and give every eligible card a slot", () => {
    // The first card drawn from each sheet samples exactly one position.
    const sampleSheet = (slot: number, size: number) =>
        Array.from({ length: size }, (_, index) => generateBooster(set, () => (index + .5) / size)[slot].definition);
    const common = sampleSheet(0, 121);
    const uncommon = sampleSheet(6, 120);
    expect(new Set([...common, ...uncommon])).toEqual(new Set(catalogue));
    expect(catalogue).toHaveLength(84);
    expect([...common, ...uncommon].some(card => card.name === "Bronze Tablet")).toBe(false);
    expect(Object.values(BasicLandType).some(name => common.some(card => card.name === name))).toBe(false);
    const weight = (sheet: typeof common, name: string) => sheet.filter(card => card.name === name).length;
    expect(weight(common, "Atog")).toBe(4);
    expect(weight(common, "Cursed Rack")).toBe(1);
    expect(weight(common, "Urza's Mine")).toBe(6);
    expect(weight(common, "Urza's Power Plant")).toBe(6);
    expect(weight(common, "Urza's Tower")).toBe(5);
    for (const name of ["Mishra's Factory", "Strip Mine"])
        expect([weight(common, name), weight(uncommon, name)]).toEqual([1, 3]);
    expect(weight(uncommon, "Ashnod's Altar")).toBe(2);
    expect(weight(uncommon, "Mishra's Workshop")).toBe(1);
});

test("a six-pack Antiquities pod passes packs and builds four legal decks from 48 picks each", () => {
    const { packs } = draftFormats[DraftFormat.Antiquities];
    let seed = 42;
    const random = () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 2 ** 32;
    };
    const draft = new Draft(packs, set => generateBooster(set, random));
    expect(packs).toEqual(Array<CardSet>(6).fill(set));
    const seats = Array.from({ length: draftSeatCount }, (_, index) => index);

    for (let round = 1; round <= packs.length; round++) {
        expect(draft.round).toBe(round);
        expect(draft.direction).toBe(round % 2 === 1 ? PassDirection.Left : PassDirection.Right);
        for (let cardsLeft = 8; cardsLeft > 0; cardsLeft--) {
            for (const seat of seats) {
                const { pack, pool } = draft.view(seat);
                expect(pack).toHaveLength(cardsLeft);
                expect(draft.pick(seat, localPick(pack, pool).id)).toBe(true);
            }
        }
        expect(draft.publicSeats().map(seat => seat.picks)).toEqual(seats.map(() => round * 8));
        if (round < packs.length) {
            expect(draft.phase).toBe(DraftPhase.Review);
            expect(draft.openNextPack()).toBe(true);
        }
    }

    expect(draft.phase).toBe(DraftPhase.DeckBuilding);
    expect(new Set(seats.flatMap(seat => draft.view(seat).pool.map(card => card.id))).size).toBe(48 * draftSeatCount);
    for (const seat of seats) {
        const { pool } = draft.view(seat);
        const { deck, guidance } = suggestDraftDeck(pool);
        expect(draftDeckSize(deck)).toBe(40);
        expect(buildDraftDeck(pool, deck, guidance)).toBeDefined();
        expect(pool.some(card => card.definition.types.includes(CardType.Creature))).toBe(true);
    }
});
