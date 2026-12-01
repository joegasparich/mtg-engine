import { type AbilityAmount,resolveAbilityAmount,roundAbilityAmount } from "@engine/abilities/AbilityAmount";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { AbilityPart_Arithmetic } from "./AbilityPart_Arithmetic";

@RegisterAbilityPart
export class AbilityPart_Subtract extends AbilityPart_Arithmetic {
    subtract: AbilityAmount;

    protected calculate() {
        const value = resolveAbilityAmount(this.value, this.ability);
        const subtract = resolveAbilityAmount(this.subtract, this.ability);
        if (value === undefined || subtract === undefined) return;
        return roundAbilityAmount(value - subtract, this.rounding);
    }
}
