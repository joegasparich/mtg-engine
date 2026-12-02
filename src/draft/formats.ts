import { CardSet } from "~/defs";

export const draftSeatCount = 4;

export type BoosterSet = CardSet.Unlimited
    | CardSet.ArabianNights | CardSet.Antiquities | CardSet.Revised | CardSet.Legends;

export const boosterSets: Readonly<Record<BoosterSet, { label: string; slots: readonly number[] }>> = {
    [CardSet.Unlimited]: { label: "Unlimited", slots: [11, 3, 1] },
    [CardSet.ArabianNights]: { label: "Arabian Nights", slots: [6, 2] },
    [CardSet.Antiquities]: { label: "Antiquities", slots: [6, 2] },
    [CardSet.Revised]: { label: "Revised", slots: [11, 3, 1] },
    [CardSet.Legends]: { label: "Legends", slots: [11, 3, 1] },
};
