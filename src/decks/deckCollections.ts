import { alphaBetaDecks } from "./alphaBeta";
import { antiquitiesDecks } from "./antiquities";
import { arabianNightsDecks } from "./arabianNights";

export enum DeckSet {
    AlphaBeta = "alpha-beta",
    ArabianNights = "arabian-nights",
    Antiquities = "antiquities",
}

export type DeckList = {
    readonly name: string;
    readonly guidance: string;
    readonly cards: Readonly<Record<string, number>>;
};

export const deckSets: Readonly<Record<DeckSet, {
    label: string;
    decks: readonly DeckList[];
}>> = {
    [DeckSet.AlphaBeta]: {
        label: "Alpha/Beta",
        decks: alphaBetaDecks,
    },
    [DeckSet.ArabianNights]: {
        label: "Arabian Nights",
        decks: arabianNightsDecks,
    },
    [DeckSet.Antiquities]: {
        label: "Antiquities",
        decks: antiquitiesDecks,
    },
};
