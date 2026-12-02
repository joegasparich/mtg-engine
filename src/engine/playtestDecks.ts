import { deckSets,type DeckSet } from "~/decks/deckCollections";
import { shuffleArray } from "@utility/arrayUtility";

export function chooseStartingDecks(count: 2 | 4, set: DeckSet) {
    const { label, decks } = deckSets[set];
    if (decks.length < count) throw new Error(`Not enough ${label} decks for ${count} players`);

    const shuffledDecks = [...decks];
    shuffleArray(shuffledDecks);
    return shuffledDecks.slice(0, count);
}
