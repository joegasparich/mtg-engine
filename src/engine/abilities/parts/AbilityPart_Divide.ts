import { type AbilityAmount,resolveAbilityAmount } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { AbilityPart_Arithmetic } from "./AbilityPart_Arithmetic";

@RegisterAbilityPart
export class AbilityPart_Divide extends AbilityPart_Arithmetic {
    divisor: AbilityAmount;

    protected calculate(value: number) {
        const divisor = resolveAbilityAmount(this.divisor, this.ability);
        return divisor === undefined || divisor === 0 ? NaN : value / divisor;
    }
}
