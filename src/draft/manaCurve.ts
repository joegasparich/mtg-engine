import { type ManaCost,ManaUtility } from "@engine/mana";
import { CardType } from "~/defs";
import type { DraftCard } from "./draft";

export const draftManaCurveLabels = ["0", "1", "2", "3", "4", "5", "6", "7+"] as const;

export function printedManaValue(cost = "") {
    // CR 202.3e. X counts as zero while a card is off the stack.
    return ManaUtility.getManaValue(ManaUtility.parseManaString<ManaCost>(cost));
}

export function draftManaCurveCounts(cards: readonly DraftCard[]) {
    const counts = Array<number>(draftManaCurveLabels.length).fill(0);
    for (const { definition } of cards) {
        if (!definition.types.includes(CardType.Land))
            counts[Math.min(printedManaValue(definition.cost), counts.length - 1)]++;
    }
    return counts;
}
