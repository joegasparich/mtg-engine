import { deckSets,type DeckSet,type DeckStyle } from "~/decks/deckCollections";
import { shuffleArray } from "@utility/arrayUtility";

export function chooseStartingDecks(count: 2 | 4, set: DeckSet, style: DeckStyle) {
    const decks = [...deckSets[set].collections[style]];
    if (decks.length < count) throw new Error(`Not enough ${style} decks for ${count} players in ${set}`);

    shuffleArray(decks);
    return decks.slice(0, count);
}
