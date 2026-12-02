import { alphaBetaArchetypes,alphaBetaMeta } from "./alphaBeta";

export enum DeckSet {
    AlphaBeta = "alpha-beta",
}

export enum DeckStyle {
    Archetypes = "Archetypes",
    Meta = "Meta",
}

export type DeckList = {
    readonly name: string;
    readonly guidance: string;
    readonly cards: Readonly<Record<string, number>>;
};

export const deckSets: Readonly<Record<DeckSet, {
    label: string;
    collections: Record<DeckStyle, readonly DeckList[]>;
}>> = {
    [DeckSet.AlphaBeta]: {
        label: "Alpha/Beta",
        collections: {
            [DeckStyle.Archetypes]: alphaBetaArchetypes,
            [DeckStyle.Meta]: alphaBetaMeta,
        },
    },
};
