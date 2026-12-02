import { CardSet } from "~/defs";

export const draftSeatCount = 4;

export type BoosterSet = CardSet.Alpha | CardSet.Beta | CardSet.Unlimited
    | CardSet.ArabianNights | CardSet.Antiquities | CardSet.Revised | CardSet.Legends;

export const boosterSets: Readonly<Record<BoosterSet, { label: string; slots: readonly number[] }>> = {
    [CardSet.Alpha]: { label: "Alpha", slots: [11, 3, 1] },
    [CardSet.Beta]: { label: "Beta", slots: [11, 3, 1] },
    [CardSet.Unlimited]: { label: "Unlimited", slots: [11, 3, 1] },
    [CardSet.ArabianNights]: { label: "Arabian Nights", slots: [6, 2] },
    [CardSet.Antiquities]: { label: "Antiquities", slots: [6, 2] },
    [CardSet.Revised]: { label: "Revised", slots: [11, 3, 1] },
    [CardSet.Legends]: { label: "Legends", slots: [11, 3, 1] },
};

export enum DraftFormat {
    BetaArabianNights = "beta-arabian-nights",
    Alpha = "alpha",
    Beta = "beta",
    Unlimited = "unlimited",
    ArabianNights = "arabian-nights",
    Antiquities = "antiquities",
    Revised = "revised",
    Legends = "legends",
}

export const draftFormats: Readonly<Record<DraftFormat, { label: string; packs: readonly BoosterSet[] }>> = {
    [DraftFormat.BetaArabianNights]: {
        label: "2 Beta + 2 Arabian Nights · 46 picks",
        packs: [CardSet.Beta, CardSet.Beta, CardSet.ArabianNights, CardSet.ArabianNights],
    },
    [DraftFormat.Alpha]: { label: "3 Alpha · 45 picks", packs: Array<BoosterSet>(3).fill(CardSet.Alpha) },
    [DraftFormat.Beta]: { label: "3 Beta · 45 picks", packs: Array<BoosterSet>(3).fill(CardSet.Beta) },
    [DraftFormat.Unlimited]: { label: "3 Unlimited · 45 picks", packs: Array<BoosterSet>(3).fill(CardSet.Unlimited) },
    [DraftFormat.ArabianNights]: {
        label: "6 Arabian Nights · 48 picks", packs: Array<BoosterSet>(6).fill(CardSet.ArabianNights),
    },
    [DraftFormat.Antiquities]: {
        label: "6 Antiquities · 48 picks", packs: Array<BoosterSet>(6).fill(CardSet.Antiquities),
    },
    [DraftFormat.Revised]: { label: "3 Revised · 45 picks", packs: Array<BoosterSet>(3).fill(CardSet.Revised) },
    [DraftFormat.Legends]: { label: "3 Legends · 45 picks", packs: Array<BoosterSet>(3).fill(CardSet.Legends) },
};
