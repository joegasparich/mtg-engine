import { RegisterAbilityPart } from "@engine/abilities/registry";
import { AbilityPart_Effect } from "./effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_SaveValue extends AbilityPart_Effect {
    literal: unknown;
    saveAs: string;
    outSignal?: string;

    perform() {
        this.ability.slate[this.saveAs] = [this.literal];
        if (this.outSignal)
            this.ability.fireSignal(this.outSignal);
    }
}
