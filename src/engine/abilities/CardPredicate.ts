import { CombatManager } from "@engine/CombatManager";
import { GameEvent_SacrificePermanent } from "@engine/events/GameEvent_ChangeCardZone";
import gameEventManager from "@engine/events/GameEventManager";
import { type CardObject,Permanent } from "@engine/GameObject";
import { ManaUtility } from "@engine/mana";
import { Battlefield } from "@engine/Zone";
import type { CardPredicate } from "~/defs";

// Fields are conjunctive. An anyOf group also requires at least one matching alternative.
export function matchesCardPredicate(card: CardObject, predicate: CardPredicate = {}): boolean {
    const { attackedThisTurn, baseSubtype, blocking, cardName, cardType, anyOf, cardSubtype, colour, controlledSinceTurnStart,
        excludedSubtype, hasManaAbility, manaValueEquals, onBattlefield, tapped, unblocked } = predicate;
    // 105.2: An object can match any of its current colours.
    return (!onBattlefield || card.zone instanceof Battlefield)
        && (predicate.token === undefined || card.card.isToken === predicate.token)
        // 202.3e: A spell's stack cost includes its own announced X.
        && (manaValueEquals === undefined || ManaUtility.getManaValue(card.cost) === manaValueEquals)
        && (cardName === undefined || card.name === cardName)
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
        && (unblocked === undefined || (card instanceof Permanent && CombatManager.isUnblocked(card) === unblocked))
        && (predicate.canBeSacrificed === undefined || (card instanceof Permanent && card.zone instanceof Battlefield
            && gameEventManager.checkEvent(new GameEvent_SacrificePermanent(card.controller, card))) === predicate.canBeSacrificed);
}
