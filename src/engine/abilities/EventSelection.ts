import { type Ability,type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import type { CardState } from "@engine/CardState";
import gameEventManager from "@engine/events/GameEventManager";
import { type RulesEvent,RulesEventType } from "@engine/events/RulesEvent";
import type { CardObject } from "@engine/GameObject";
import type { Zone,ZoneKind } from "@engine/Zone";
import type { CardPredicate } from "~/defs";

type ZoneChangeFilter = {
    zone?: ZoneKind;
    object?: GrammarKey;
    controlledBy?: GrammarKey;
    predicate?: CardPredicate;
};

export type EventFilter =
    | { type: RulesEventType.AbilityActivated; ability?: GrammarKey }
    | { type: RulesEventType.ZoneChanged; before?: ZoneChangeFilter; after?: ZoneChangeFilter }
    | { type: RulesEventType.DamageDealt; source?: GrammarKey; recipient?: GrammarKey }
    | { type: Exclude<RulesEventType, RulesEventType.AbilityActivated | RulesEventType.ZoneChanged | RulesEventType.DamageDealt> };

function matchesZone(ability: Ability, filter: ZoneChangeFilter | undefined, object: CardObject, zone: Zone | undefined, state: CardState) {
    if (!filter) return true;
    return (filter.zone === undefined || zone?.kind === filter.zone)
        && (!filter.predicate || matchesCardPredicate(state, filter.predicate))
        && (filter.object === undefined || object === resolveAbilityGrammar(filter.object, ability))
        && (filter.controlledBy === undefined || (state.controller !== undefined
            && state.controller === resolveAbilityGrammar(filter.controlledBy, ability)));
}

export function selectEventsThisTurn<T extends RulesEventType>(ability: Ability, filter: EventFilter & { type: T }): Extract<RulesEvent, { type: T }>[];
export function selectEventsThisTurn(ability: Ability, filter: EventFilter): RulesEvent[] {
    const { rules } = gameEventManager;
    switch (filter.type) {
        case RulesEventType.AbilityActivated: {
            const activated = filter.ability === undefined ? undefined : resolveAbilityGrammar(filter.ability, ability);
            return rules.eventsThisTurn(filter.type).filter(event => filter.ability === undefined || event.ability === activated);
        }
        case RulesEventType.ZoneChanged:
            return rules.eventsThisTurn(filter.type).filter(event =>
                matchesZone(ability, filter.before, event.oldObject, event.oldZone, event.before)
                && matchesZone(ability, filter.after, event.newObject, event.newZone, event.after));
        case RulesEventType.DamageDealt: {
            const source = filter.source === undefined ? undefined : resolveAbilityGrammar(filter.source, ability);
            const recipient = filter.recipient === undefined ? undefined : resolveAbilityGrammar(filter.recipient, ability);
            return rules.eventsThisTurn(filter.type).filter(event =>
                (filter.source === undefined || event.source === source)
                && (filter.recipient === undefined || event.recipient === recipient));
        }
        default:
            return rules.eventsThisTurn(filter.type);
    }
}
