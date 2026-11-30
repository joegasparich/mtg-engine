import { selectEventsThisTurn } from "@engine/abilities/EventSelection";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { RulesEventType } from "@engine/events/RulesEvent";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_SimulacrumDamage extends AbilityPart_Effect {
    saveAs: string;
    outSignal?: string;

    perform() {
        const events = selectEventsThisTurn(this.ability, { type: RulesEventType.DamageDealt, recipient: "THIS.controller" });
        this.ability.slate[this.saveAs] = [events.reduce((total, event) => total + event.amount, 0)];
        if (this.outSignal)
            this.ability.fireSignal(this.outSignal);
    }
}
