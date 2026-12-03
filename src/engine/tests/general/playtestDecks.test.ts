import basicLands from "../../../../cards.json";
import alpha from "../../../../cards_lea.json";
import beta from "../../../../cards_leb.json";
import arabianNights from "../../../../cards_arn.json";
import antiquities from "../../../../cards_atq.json";
import legends from "../../../../cards_leg.json";
import { DeckSet,deckSets } from "~/decks/deckCollections";
import { revisedNonbasicSheets } from "~/draft/revisedSheets";
import { cardData } from "~/index";
import { chooseCommanderDecks,chooseStartingDecks,deckCardIndexes } from "@engine/playtestDecks";
import { elderDragonDecks } from "~/decks/elderDragons";
import { colourIdentity,resolveCommanderDeck } from "~/decks/commanderDeck";
import { CardSet,CardSupertype,CardType } from "~/defs";

const basicLandNames = new Set(basicLands.map(card => card.name));
const alphaBetaCards = [...basicLands, ...alpha, ...beta];
const revisedNames = new Set<string>(Object.values(revisedNonbasicSheets).flat());
const revised = cardData.filter(card => basicLandNames.has(card.name) || revisedNames.has(card.name));

test.each([
    { set: DeckSet.AlphaBeta, catalogue: alphaBetaCards },
    { set: DeckSet.ArabianNights, catalogue: [...alphaBetaCards, ...arabianNights] },
    { set: DeckSet.Antiquities, catalogue: [...alphaBetaCards, ...arabianNights, ...antiquities] },
    { set: DeckSet.Revised, catalogue: revised },
    { set: DeckSet.Legends, catalogue: [...alphaBetaCards, ...arabianNights, ...antiquities, ...legends] },
])("$set contains distinct, complete decks from the era", ({ set, catalogue }) => {
    const cardNames = new Set(catalogue.map(card => card.name));
    const { decks } = deckSets[set];
    expect(decks.length).toBeGreaterThanOrEqual(4);
    expect(new Set(decks.map(deck => deck.name)).size).toBe(decks.length);
    expect(new Set(decks.map(({ cards }) => JSON.stringify(Object.entries(cards).sort()))).size).toBe(decks.length);
    for (const { name, guidance, cards } of decks) {
        expect(guidance.trim(), name).not.toBe("");
        let size = 0;
        for (const [card, copies] of Object.entries(cards)) {
            expect(cardNames.has(card), `${name}: ${card}`).toBe(true);
            expect(Number.isInteger(copies) && copies > 0, `${name}: ${card}`).toBe(true);
            if (!basicLandNames.has(card)) expect(copies, `${name}: ${card}`).toBeLessThanOrEqual(4);
            size += copies;
        }
        expect(size, name).toBe(40);
    }
});

test.each([
    ["Rubinia's Guard", "Rubinia Soulsinger"],
    ["Adun's Second Muster", "Adun Oakenshield"],
    ["Tetsuo's Ambush", "Tetsuo Umezawa"],
    ["Marked for Ramses", "Ramses Overdark"],
])("%s features %s and other legendary creatures from Legends", (name, flagship) => {
    const list = deckSets[DeckSet.Legends].decks.find(deck => deck.name === name);
    expect(list).toBeDefined();
    const creatures = deckCardIndexes(list).map(index => cardData[index]).filter(card =>
        card.printing?.set === CardSet.Legends && card.types.includes(CardType.Creature)
        && card.supertypes?.includes(CardSupertype.Legendary));
    expect(creatures.filter(card => card.name === flagship).length).toBeGreaterThanOrEqual(3);
    expect(creatures.length).toBeGreaterThanOrEqual(7);
    expect(new Set(creatures.map(card => card.name)).size).toBeGreaterThanOrEqual(3);
});

test("Legends Commander provides five legal singleton decks with distinct Elder Dragon commanders", () => {
    expect(elderDragonDecks.map(deck => deck.commander)).toEqual([
        "Arcades Sabboth", "Chromium", "Nicol Bolas", "Palladia-Mors", "Vaevictis Asmadi",
    ]);
    for (const list of elderDragonDecks) {
        const { commander, deck } = resolveCommanderDeck(list);
        expect(commander.printing.set).toBe(CardSet.Legends);
        expect(commander.subtypes).toEqual(["Elder", "Dragon"]);
        expect(deck).toHaveLength(99);
        expect(deck).not.toContain(commander);
        expect(deck.filter(card => card.types.includes(CardType.Land))).toHaveLength(42);
        expect(deck.filter(card => card.printing.set === CardSet.Legends).length).toBeGreaterThan(31);
        expect(deck.every(card => [CardSet.Alpha, CardSet.Beta, CardSet.ArabianNights, CardSet.Antiquities, CardSet.Legends]
            .includes(card.printing.set))).toBe(true);
    }
});

test("Commander deals four distinct decks and reserves the chosen dragon for the human", () => {
    for (const selection of [undefined, ...elderDragonDecks.map(deck => deck.commander)]) {
        const dealt = chooseCommanderDecks(selection);
        expect(dealt).toHaveLength(4);
        expect(new Set(dealt).size).toBe(4);
        if (selection) expect(dealt[0].commander).toBe(selection);
    }
});

test.each([
    ["missing card", "No Such Card", 1, "Unknown card"],
    ["banned card", "Karakas", 1, "banned"],
    ["duplicate spell", "Sol Ring", 2, "singleton"],
    ["off-color basic land", "Mountain", 1, "color identity"],
    ["off-color dual land", "Plateau", 1, "color identity"],
    ["illegal quantity", "Forest", 0, "Invalid count"],
    ["incorrect size", "Forest", 1, "99 cards"],
    ["duplicate commander", "Arcades Sabboth", 1, "Invalid count"],
] as const)("Commander validation rejects a deck with %s", (_, name, count, error) => {
    const deck = elderDragonDecks[0];
    expect(() => resolveCommanderDeck({ ...deck, cards: { ...deck.cards, [name]: count } })).toThrow(error);
});

test("colored rules symbols contribute to identity, and reminder text and color words do not", () => {
    const card = cardData.find(card => card.name === "Celestial Prism");
    expect([...colourIdentity({ ...card, abilities: [
        { rulesText: "Add {U}. (You may spend {B}.) Choose a red creature.", parts: {} },
        { rulesText: "{G/W}: Draw a card.", parts: {} },
    ] })].sort()).toEqual(["G", "U", "W"]);
});

test.each([
    [DeckSet.ArabianNights, arabianNights],
    [DeckSet.Antiquities, antiquities],
    [DeckSet.Legends, legends],
] as const)("%s decks draw most nonbasic slots from the featured set", (set, featured) => {
    const featuredCards = new Set(featured.map(card => card.name));
    for (const { name, cards } of deckSets[set].decks) {
        const nonbasic = Object.entries(cards).filter(([card]) => !basicLandNames.has(card));
        const featuredCount = nonbasic.reduce((sum, [card, copies]) => sum + (featuredCards.has(card) ? copies : 0), 0);
        const nonbasicCount = nonbasic.reduce((sum, [, copies]) => sum + copies, 0);
        expect(featuredCount, name).toBeGreaterThan(nonbasicCount / 2);
    }
});

test.each([
    [DeckSet.Antiquities, 2],
    [DeckSet.Antiquities, 4],
    [DeckSet.Revised, 2],
    [DeckSet.Revised, 4],
    [DeckSet.Legends, 2],
    [DeckSet.Legends, 4],
] as const)("%s deals %i distinct themed decks", (set, count) => {
    const decks = chooseStartingDecks(count, set);
    expect(decks).toHaveLength(count);
    expect(new Set(decks.map(deck => deck.name)).size).toBe(count);
    expect(deckSets[set].decks).toEqual(expect.arrayContaining(decks));
});
