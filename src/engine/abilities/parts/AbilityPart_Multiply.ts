import { resolveAbilityAmount,roundAbilityAmount } from "@engine/abilities/AbilityAmount";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { AbilityPart_Arithmetic } from "./AbilityPart_Arithmetic";

@RegisterAbilityPart
export class AbilityPart_Multiply extends AbilityPart_Arithmetic {
    factor: number;

    protected calculate() {
        const value = resolveAbilityAmount(this.value, this.ability);
        return value === undefined ? undefined : roundAbilityAmount(value * this.factor, this.rounding);
    }
}
