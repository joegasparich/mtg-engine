import { RegisterAbilityPart } from "@engine/abilities/registry";
import { AbilityPart_Arithmetic } from "./AbilityPart_Arithmetic";

@RegisterAbilityPart
export class AbilityPart_Multiply extends AbilityPart_Arithmetic {
    factor: number;

    protected calculate(value: number) {
        return value * this.factor;
    }
}
