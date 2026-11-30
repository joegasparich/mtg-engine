import { type EventFilter,selectEventsThisTurn } from "@engine/abilities/EventSelection";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { AbilityPart_Effect } from "./effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_CountEvents extends AbilityPart_Effect {
    event: EventFilter;
    saveAs: string;
    outSignal?: string;

    perform() {
        this.ability.slate[this.saveAs] = [selectEventsThisTurn(this.ability, this.event).length];
        if (this.outSignal)
            this.ability.fireSignal(this.outSignal);
    }
}
