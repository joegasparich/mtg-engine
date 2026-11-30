import { type EventFilter,selectEventsThisTurn } from "@engine/abilities/EventSelection";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { AbilityPart } from "./AbilityPart";

@RegisterAbilityPart
export class AbilityPart_EventCondition extends AbilityPart {
    event: EventFilter;

    meetsCondition() {
        return selectEventsThisTurn(this.ability, this.event).length > 0;
    }
}
