import { type AbilityAmount,resolveAbilityAmount,roundAbilityAmount } from "@engine/abilities/AbilityAmount";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { AbilityPart_Arithmetic } from "./AbilityPart_Arithmetic";

@RegisterAbilityPart
export class AbilityPart_Divide extends AbilityPart_Arithmetic {
    divisor: AbilityAmount;

    protected calculate() {
        const value = resolveAbilityAmount(this.value, this.ability);
        const divisor = resolveAbilityAmount(this.divisor, this.ability);
        if (value === undefined || divisor === undefined || divisor === 0) return;
        return roundAbilityAmount(value / divisor, this.rounding);
    }
}
