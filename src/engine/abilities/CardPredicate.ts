import { type CardState,readCardState } from "@engine/CardState";
import { CardObject } from "@engine/GameObject";
import type { CardPredicate } from "~/defs";

// Fields are conjunctive. An anyOf group also requires at least one matching alternative.
export function matchesCardPredicate(card: CardObject | CardState, predicate: CardPredicate = {}): boolean {
    const state = card instanceof CardObject ? readCardState(card) : card;
    const { attackedThisTurn, baseSubtype, blocking, cardName, cardType, anyOf, cardSubtype, colour, controlledSinceTurnStart,
        excludedSubtype, hasManaAbility, manaValueEquals, onBattlefield, tapped, unblocked, token, canBeSacrificed } = predicate;
    return (!onBattlefield || state.onBattlefield)
        && (token === undefined || state.token === token)
        // 202.3e: A spell's stack cost includes its own announced X.
        && (manaValueEquals === undefined || state.manaValue === manaValueEquals)
        && (cardName === undefined || state.name === cardName)
        && (!cardType || state.types.includes(cardType))
        && (!anyOf || anyOf.some(alternative => matchesCardPredicate(state, alternative)))
        && (!colour || state.colours.has(colour))
        && (!baseSubtype || state.baseSubtypes.includes(baseSubtype))
        && (!excludedSubtype || !state.subtypes.includes(excludedSubtype))
        && (attackedThisTurn === undefined || state.attackedThisTurn === attackedThisTurn)
        && (controlledSinceTurnStart === undefined || state.controlledSinceTurnStart === controlledSinceTurnStart)
        && (!cardSubtype || state.subtypes.includes(cardSubtype))
        && (hasManaAbility === undefined || state.hasManaAbility === hasManaAbility)
        && (tapped === undefined || state.tapped === tapped)
        && (blocking === undefined || state.blocking === blocking)
        && (unblocked === undefined || state.unblocked === unblocked)
        && (canBeSacrificed === undefined || state.canBeSacrificed === canBeSacrificed);
}
