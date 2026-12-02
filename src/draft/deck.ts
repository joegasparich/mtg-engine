import { BasicLandType } from "~/defs";
import type { DeckList } from "~/decks/deckCollections";
import type { DraftCard } from "./draft";

export const draftDeckMinimum = 40;
export const basicLands = Object.values(BasicLandType);

export type DraftDeck = {
    readonly cards: readonly number[];
    readonly lands: Readonly<Partial<Record<BasicLandType, number>>>;
};

export function draftDeckSize(deck: DraftDeck) {
    return deck.cards.length + basicLands.reduce((total, land) => total + (deck.lands[land] ?? 0), 0);
}

export function buildDraftDeck(pool: readonly DraftCard[], deck: DraftDeck, guidance = "") {
    const available = new Map(pool.map(card => [card.id, card.definition.name]));
    const selected = new Set(deck.cards);
    // CR 100.2b and 100.5. Any number of drafted copies, any number of ordinary basics, and no deck-size maximum.
    if (selected.size !== deck.cards.length || deck.cards.some(id => !available.has(id))) return;
    if (Object.entries(deck.lands).some(([land, count]) => !basicLands.some(basic => basic === land)
        || !Number.isSafeInteger(count) || count < 0)) return;
    const size = draftDeckSize(deck);
    if (size < draftDeckMinimum || !Number.isSafeInteger(size)) return;

    const cards: Record<string, number> = {};
    for (const id of selected) {
        const name = available.get(id);
        cards[name] = (cards[name] ?? 0) + 1;
    }
    for (const land of basicLands) {
        const copies = deck.lands[land];
        if (copies) cards[land] = (cards[land] ?? 0) + copies;
    }
    const main: DeckList = { name: "Draft deck", guidance, cards };
    // CR 100.4b. Unselected cards form the sideboard.
    return { main, sideboard: pool.filter(card => !selected.has(card.id)) };
}
