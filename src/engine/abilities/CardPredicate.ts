import { CombatManager } from "@engine/CombatManager";
import { type CardObject,Permanent } from "@engine/GameObject";
import { ManaUtility } from "@engine/mana";
import { Battlefield } from "@engine/Zone";
import type { CardPredicate } from "~/defs";

// Fields are conjunctive. An anyOf group also requires at least one matching alternative.
export function matchesCardPredicate(card: CardObject, predicate: CardPredicate = {}): boolean {
    const { attackedThisTurn, baseSubtype, blocking, cardType, anyOf, cardSubtype, colour, controlledSinceTurnStart,
        excludedSubtype, hasManaAbility, manaValueEquals, onBattlefield, tapped, unblocked } = predicate;
    // 105.2: An object can match any of its current colours.
    return (!onBattlefield || card.zone instanceof Battlefield)
        // 202.3e: A spell's stack cost includes its own announced X.
        && (manaValueEquals === undefined || ManaUtility.getManaValue(card.cost) === manaValueEquals)
        && (!cardType || card.hasType(cardType))
        && (!anyOf || anyOf.some(alternative => matchesCardPredicate(card, alternative)))
        && (!colour || card.colours.has(colour))
        && (!baseSubtype || card.hasBaseSubtype(baseSubtype))
        && (!excludedSubtype || !card.subtypes.includes(excludedSubtype))
        && (attackedThisTurn === undefined || (card instanceof Permanent && card.attackedThisTurn === attackedThisTurn))
        && (controlledSinceTurnStart === undefined || (card instanceof Permanent && card.controlledSinceTurnStart === controlledSinceTurnStart))
        && (!cardSubtype || card.subtypes.includes(cardSubtype))
        && (hasManaAbility === undefined || card.abilities.some(ability => ability.def.isManaAbility) === hasManaAbility)
        && (tapped === undefined || (card instanceof Permanent && card.tapped === tapped))
        && (blocking === undefined || (card instanceof Permanent && CombatManager.isBlocking(card) === blocking))
        && (unblocked === undefined || (card instanceof Permanent && CombatManager.isUnblocked(card) === unblocked));
}
