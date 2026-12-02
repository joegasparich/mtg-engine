import { type CardState,readCardState } from "@engine/CardState";
import { CardObject } from "@engine/GameObject";
import type { CardPredicate } from "~/defs";
import { cardData } from "~/index";
import { matchesComparison } from "./NumericComparison";

// Fields are conjunctive. Groups match when at least one (anyOf) or no (noneOf) alternative matches.
export function matchesCardPredicate(card: CardObject | CardState, predicate: CardPredicate = {}): boolean {
    const state = card instanceof CardObject ? readCardState(card) : card;
    const { attackedThisTurn, attacking, baseSubtype, blocking, cardName, cardType, anyOf, noneOf, cardSubtype, colour, controlledSinceTurnStart,
        hasManaAbility, manaValueEquals, onBattlefield, tapped, unblocked, token, enchanted, canBeSacrificed } = predicate;
    return (!onBattlefield || state.onBattlefield)
        && (token === undefined || state.token === token)
        && (enchanted === undefined || state.enchanted === enchanted)
        // 202.3e: A spell's stack cost includes its own announced X.
        && (manaValueEquals === undefined || state.manaValue === manaValueEquals)
        && (!predicate.power || matchesComparison(state.power, predicate.power))
        && (!predicate.toughness || matchesComparison(state.toughness, predicate.toughness))
        && (cardName === undefined || state.name === cardName)
        && (!predicate.originalSet || cardData.find(definition => definition.name === state.name)?.printing?.set === predicate.originalSet)
        && (!cardType || state.types.includes(cardType))
        && (!predicate.cardSupertype || state.supertypes.includes(predicate.cardSupertype))
        && (!predicate.keyword || state.keywords.includes(predicate.keyword))
        && (!anyOf || anyOf.some(alternative => matchesCardPredicate(state, alternative)))
        && !noneOf?.some(alternative => matchesCardPredicate(state, alternative))
        && (colour === undefined || (typeof colour === "string" && state.colours.has(colour)))
        && (!baseSubtype || state.baseSubtypes.includes(baseSubtype))
        && (attackedThisTurn === undefined || state.attackedThisTurn === attackedThisTurn)
        && (controlledSinceTurnStart === undefined || state.controlledSinceTurnStart === controlledSinceTurnStart)
        && (!cardSubtype || state.subtypes.includes(cardSubtype))
        && (hasManaAbility === undefined || state.hasManaAbility === hasManaAbility)
        && (tapped === undefined || state.tapped === tapped)
        && (attacking === undefined || state.attacking === attacking)
        && (blocking === undefined || state.blocking === blocking)
        && (unblocked === undefined || state.unblocked === unblocked)
        && (canBeSacrificed === undefined || state.canBeSacrificed === canBeSacrificed);
}
