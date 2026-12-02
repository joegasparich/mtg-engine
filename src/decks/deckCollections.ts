import { alphaBetaDecks } from "./alphaBeta";
import { antiquitiesDecks } from "./antiquities";
import { arabianNightsDecks } from "./arabianNights";
import { legendsDecks } from "./legends";
import { revisedDecks } from "./revised";

export enum DeckSet {
    AlphaBeta = "alpha-beta",
    ArabianNights = "arabian-nights",
    Antiquities = "antiquities",
    Revised = "revised",
    Legends = "legends",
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
    [DeckSet.Revised]: {
        label: "Revised",
        decks: revisedDecks,
    },
    [DeckSet.Legends]: {
        label: "Legends",
        decks: legendsDecks,
    },
};
