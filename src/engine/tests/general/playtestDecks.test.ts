import basicLands from "../../../../cards.json";
import alpha from "../../../../cards_lea.json";
import beta from "../../../../cards_leb.json";
import arabianNights from "../../../../cards_arn.json";
import { DeckSet,deckSets } from "~/decks/deckCollections";

const basicLandNames = new Set(basicLands.map(card => card.name));
const alphaBetaCards = [...basicLands, ...alpha, ...beta];

test.each([
    { set: DeckSet.AlphaBeta, catalogue: alphaBetaCards },
    { set: DeckSet.ArabianNights, catalogue: [...alphaBetaCards, ...arabianNights] },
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

test("Arabian Nights decks draw most nonbasic slots from the featured set", () => {
    const featuredCards = new Set(arabianNights.map(card => card.name));
    for (const { name, cards } of deckSets[DeckSet.ArabianNights].decks) {
        const nonbasic = Object.entries(cards).filter(([card]) => !basicLandNames.has(card));
        const featuredCount = nonbasic.reduce((sum, [card, copies]) => sum + (featuredCards.has(card) ? copies : 0), 0);
        const nonbasicCount = nonbasic.reduce((sum, [, copies]) => sum + copies, 0);
        expect(featuredCount, name).toBeGreaterThan(nonbasicCount / 2);
    }
});
