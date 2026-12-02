import { BasicLandType,CardRarity,CardSet } from "~/defs";
import { cardData } from "~/index";
import { generateBooster,PrintSheet } from "./boosters";
import { Draft,DraftPhase,PassDirection } from "./draft";
import { buildDraftDeck } from "./deck";
import { DraftFormat,draftFormats } from "./formats";
import { suggestDraftDeck } from "./localDraft";
import { draftManaCurveCounts } from "./manaCurve";
import { revisedNonbasicSheets } from "./revisedSheets";

test.each([CardSet.Alpha, CardSet.Beta, CardSet.Unlimited] as const)("%s boosters have 11/3/1 slots with historical basic lands", set => {
    const main = generateBooster(set, () => 0);
    expect(main.map(card => card.sheet)).toEqual([
        ...Array<number>(11).fill(PrintSheet.Common), ...Array<number>(3).fill(PrintSheet.Uncommon), PrintSheet.Rare,
    ]);
    expect(main.every(card => card.set === set)).toBe(true);
    const landPack = generateBooster(set, () => .9999);
    expect(landPack.at(-1).definition.name).toBe(BasicLandType.Island);
    expect(landPack[0].definition.name).toBe(BasicLandType.Forest);
    const commons = new Set(Array.from({ length: 121 }, (_, index) => generateBooster(set, () => index / 121)[0].definition.name));
    expect(commons.has("Circle of Protection: Black")).toBe(set !== CardSet.Alpha);
    expect(commons.has("Contract from Below")).toBe(false);
});

test("Arabian Nights has six common-sheet slots and two uncommon-sheet slots", () => {
    const pack = generateBooster(CardSet.ArabianNights, () => .9999);
    expect(pack.map(card => card.sheet)).toEqual([...Array<number>(6).fill(PrintSheet.Common), PrintSheet.Uncommon, PrintSheet.Uncommon]);
    expect(pack[0].definition.name).toBe(BasicLandType.Mountain);
    expect(pack.slice(0, 6).every(card => card.definition.printing.rarity === CardRarity.Common)).toBe(true);
    const uncommonSheet = new Set(Array.from({ length: 121 }, (_, i) =>
        generateBooster(CardSet.ArabianNights, () => i / 121)[6].definition.printing.rarity));
    expect(uncommonSheet).toEqual(new Set([CardRarity.Rare, CardRarity.Uncommon]));
});

test("a Revised draft opens three 15-card boosters per seat", () => {
    expect(draftFormats[DraftFormat.Revised].packs).toEqual(Array<CardSet>(3).fill(CardSet.Revised));
    const pack = generateBooster(CardSet.Revised, () => 0);
    expect(pack.map(card => card.sheet)).toEqual([
        ...Array<PrintSheet>(11).fill(PrintSheet.Common), ...Array<PrintSheet>(3).fill(PrintSheet.Uncommon), PrintSheet.Rare,
    ]);
    expect(pack.every(card => card.set === CardSet.Revised)).toBe(true);
});

test.each([
    { rarity: CardRarity.Common, slot: 0, size: 121, lands: [8, 10, 9, 10, 9], reprint: "Kird Ape" },
    { rarity: CardRarity.Uncommon, slot: 11, size: 121, lands: [6, 2, 6, 6, 6], reprint: "Ornithopter" },
    { rarity: CardRarity.Rare, slot: 14, size: 118, lands: [0, 0, 0, 0, 0], reprint: "Dragon Engine" },
] as const)("Revised $rarity slots sample their own print sheet", ({ rarity, slot, size, lands, reprint }) => {
    const basics = Object.values(BasicLandType);
    const sheet = Array.from({ length: size }, (_, i) =>
        generateBooster(CardSet.Revised, () => (i + .5) / size)[slot].definition);
    expect(basics.map(land => sheet.filter(card => card.name === land).length)).toEqual(lands);
    const nonbasic = sheet.filter(card => !basics.some(land => land === card.name));
    expect(nonbasic.map(card => card.name).sort()).toEqual([...revisedNonbasicSheets[rarity]].sort());
    expect(nonbasic).toContain(cardData.find(card => card.name === reprint));
    for (const name of ["Black Lotus", "Contract from Below", "Darkpact", "Demonic Attorney"])
        expect(sheet.some(card => card.name === name)).toBe(false);
});

test("all seats draft privately, pass left then right, and review only between packs", () => {
    const draft = new Draft([CardSet.Beta, CardSet.ArabianNights], set => generateBooster(set, () => 0).slice(0, 3));
    const seats = [0, 1, 2, 3];
    const snapshot = () => seats.map(seat => draft.view(seat).pack.map(card => card.id));
    const pickEach = () => seats.forEach(seat => expect(draft.pick(seat, draft.view(seat).pack[0].id)).toBe(true));

    const first = snapshot();
    expect(draft.direction).toBe(PassDirection.Left);
    expect(draft.pick(0, first[1][0])).toBe(false);
    expect(draft.pick(0, first[0][0])).toBe(true);
    expect(draft.view(0).pack).toEqual([]);
    expect(draft.view(1).pool).toEqual([]);
    expect(draft.pick(0, first[0][1])).toBe(false);
    expect(draft.publicSeats()[0]).toEqual({ picks: 1, ready: true });
    for (const seat of seats.slice(1)) expect(draft.pick(seat, first[seat][0])).toBe(true);
    expect(snapshot()).toEqual([first[3], first[0], first[1], first[2]].map(pack => pack.slice(1)));
    expect(draft.openNextPack()).toBe(false);
    pickEach();
    pickEach();
    expect(draft.phase).toBe(DraftPhase.Review);
    expect(draft.view(0).pool).toHaveLength(3);
    expect(draft.view(0).pack).toEqual([]);
    expect(draft.openNextPack()).toBe(true);
    expect(draft.direction).toBe(PassDirection.Right);
    const second = snapshot();
    pickEach();
    expect(snapshot()).toEqual([second[1], second[2], second[3], second[0]].map(pack => pack.slice(1)));
    pickEach();
    pickEach();
    expect(draft.phase).toBe(DraftPhase.DeckBuilding);
    expect(new Set(seats.flatMap(seat => draft.view(seat).pool.map(card => card.id))).size).toBe(24);
    expect(draft.openNextPack()).toBe(false);
});

test("Limited decks accept extra basics and all drafted copies, sideboarding the rest", () => {
    const bolt = cardData.find(card => card.name === "Lightning Bolt");
    const pool = Array.from({ length: 6 }, (_, id) => ({
        id, definition: bolt, set: CardSet.Alpha as const, sheet: PrintSheet.Common,
    }));
    const cards = [0, 1, 2, 3, 4];
    expect(buildDraftDeck(pool, { cards, lands: { Mountain: 34 } })).toBeUndefined();
    expect(buildDraftDeck(pool, { cards: [...cards, 0], lands: { Mountain: 35 } })).toBeUndefined();
    expect(buildDraftDeck(pool, { cards: [...cards, 99], lands: { Mountain: 35 } })).toBeUndefined();
    expect(buildDraftDeck(pool, { cards, lands: { Mountain: 36, Forest: -1 } })).toBeUndefined();
    expect(buildDraftDeck(pool, { cards, lands: { Mountain: 37 } })).toEqual({
        main: { name: "Draft deck", guidance: "", cards: { "Lightning Bolt": 5, Mountain: 37 } }, sideboard: [pool[5]],
    });
    const suggested = suggestDraftDeck(pool);
    expect(buildDraftDeck(pool, suggested.deck).main.cards).toEqual({ "Lightning Bolt": 6, Mountain: 34 });
});

test("the draft mana curve ignores lands, treats X as zero, and groups values above six", () => {
    const names = ["Mountain", "City of Brass", "Black Lotus", "Fireball", "Lightning Bolt", "Grizzly Bears", "Aladdin's Lamp"];
    const pool = names.map((name, id) => ({
        id, definition: cardData.find(card => card.name === name), set: CardSet.Alpha as const, sheet: PrintSheet.Common,
    }));
    expect(draftManaCurveCounts(pool)).toEqual([1, 2, 1, 0, 0, 0, 0, 1]);
});
