import basicLands from "../../../../cards.json";
import alpha from "../../../../cards_lea.json";
import beta from "../../../../cards_leb.json";
import { DeckSet,deckSets,DeckStyle } from "~/decks/deckCollections";

const alphaBetaCards = new Set([...basicLands, ...alpha, ...beta].map(card => card.name));

test.each(Object.values(DeckStyle))("Alpha/Beta %s contains complete decks from the era", style => {
    const decks = deckSets[DeckSet.AlphaBeta].collections[style];
    expect(decks.length).toBeGreaterThanOrEqual(4);
    expect(new Set(decks.map(deck => deck.name)).size).toBe(decks.length);
    for (const { name, guidance, cards } of decks) {
        expect(guidance.trim(), name).not.toBe("");
        let size = 0;
        for (const [card, copies] of Object.entries(cards)) {
            expect(alphaBetaCards.has(card), `${name}: ${card}`).toBe(true);
            expect(Number.isInteger(copies) && copies > 0, `${name}: ${card}`).toBe(true);
            size += copies;
        }
        expect(size, name).toBe(40);
    }
});
