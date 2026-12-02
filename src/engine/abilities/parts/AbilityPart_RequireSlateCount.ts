import type { GrammarKey } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { AbilityPart_Effect } from "./effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_RequireSlateCount extends AbilityPart_Effect {
    valuesFrom: GrammarKey;
    count: number;
    outSignal: string;

    perform() {
        if (this.ability.readSlateValues(this.valuesFrom).length === this.count) this.ability.fireSignal(this.outSignal);
    }
}
