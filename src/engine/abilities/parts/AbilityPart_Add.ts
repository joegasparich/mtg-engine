import { type AbilityAmount,resolveAbilityAmount,roundAbilityAmount } from "@engine/abilities/AbilityAmount";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { AbilityPart_Arithmetic } from "./AbilityPart_Arithmetic";

@RegisterAbilityPart
export class AbilityPart_Add extends AbilityPart_Arithmetic {
    add: AbilityAmount;

    protected calculate() {
        const value = resolveAbilityAmount(this.value, this.ability);
        const add = resolveAbilityAmount(this.add, this.ability);
        if (value === undefined || add === undefined) return;
        return roundAbilityAmount(value + add, this.rounding);
    }
}
