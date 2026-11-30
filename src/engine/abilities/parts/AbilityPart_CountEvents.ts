import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { CardState } from "@engine/CardState";
import gameEventManager from "@engine/events/GameEventManager";
import { RulesEventType } from "@engine/events/RulesEvent";
import type { CardObject } from "@engine/GameObject";
import type { Zone,ZoneKind } from "@engine/Zone";
import type { CardPredicate } from "~/defs";
import { AbilityPart_Effect } from "./effect/AbilityPart_Effect";

type ZoneChangeFilter = {
    zone?: ZoneKind;
    object?: GrammarKey;
    controlledBy?: GrammarKey;
    predicate?: CardPredicate;
};

type EventFilter =
    | { type: RulesEventType.ZoneChanged; before?: ZoneChangeFilter; after?: ZoneChangeFilter }
    | { type: Exclude<RulesEventType, RulesEventType.ZoneChanged> };

@RegisterAbilityPart
export class AbilityPart_CountEvents extends AbilityPart_Effect {
    event: EventFilter;
    saveAs: string;
    outSignal?: string;

    perform() {
        const { rules } = gameEventManager;
        const filter = this.event;
        const count = filter.type === RulesEventType.ZoneChanged
            ? rules.eventsThisTurn(filter.type).filter(event =>
                this.matches(filter.before, event.oldObject, event.oldZone, event.before)
                && this.matches(filter.after, event.newObject, event.newZone, event.after)).length
            : rules.eventsThisTurn(filter.type).length;
        this.ability.slate[this.saveAs] = [count];
        if (this.outSignal)
            this.ability.fireSignal(this.outSignal);
    }

    private matches(filter: ZoneChangeFilter | undefined, object: CardObject, zone: Zone | undefined, state: CardState) {
        if (!filter) return true;
        return (filter.zone === undefined || zone?.kind === filter.zone)
            && (!filter.predicate || matchesCardPredicate(state, filter.predicate))
            && (filter.object === undefined || object === resolveAbilityGrammar(filter.object, this.ability))
            && (filter.controlledBy === undefined || (state.controller !== undefined
                && state.controller === resolveAbilityGrammar(filter.controlledBy, this.ability)));
    }
}
