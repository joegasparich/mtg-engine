import { deckSets,type DeckSet,type DeckStyle } from "~/decks/deckCollections";
import { cardData } from "~/index";
import { shuffleArray } from "@utility/arrayUtility";

export function chooseStartingDecks(count: 2 | 4, set: DeckSet, style: DeckStyle) {
    const decks = [...deckSets[set].collections[style]];
    if (decks.length < count) throw new Error(`Not enough ${style} decks for ${count} players in ${set}`);

    shuffleArray(decks);
    return decks.slice(0, count).map(deck => {
        const cardIndexes = Object.entries(deck.cards).flatMap(([name, copies]) => {
            const index = cardData.findIndex(card => card.name === name);
            if (index < 0) throw new Error(`Unknown card "${name}" in deck "${deck.name}"`);
            return Array<number>(copies).fill(index);
        });
        return { cardIndexes, guidance: deck.guidance };
    });
}
