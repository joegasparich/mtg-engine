import { deckSets,type DeckSet } from "~/decks/deckCollections";
import { elderDragonDecks } from "~/decks/elderDragons";
import { shuffleArray } from "@utility/arrayUtility";

export function chooseStartingDecks(count: 2 | 4, set: DeckSet) {
    const { label, decks } = deckSets[set];
    if (decks.length < count) throw new Error(`Not enough ${label} decks for ${count} players`);

    const shuffledDecks = [...decks];
    shuffleArray(shuffledDecks);
    return shuffledDecks.slice(0, count);
}

export function chooseCommanderDecks(commander?: string) {
    const chosen = elderDragonDecks.find(deck => deck.commander === commander);
    const otherDecks = elderDragonDecks.filter(deck => deck !== chosen);
    shuffleArray(otherDecks);
    return chosen ? [chosen, ...otherDecks.slice(0, 3)] : otherDecks.slice(0, 4);
}
