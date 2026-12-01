import type { AbilityAmount,Rounding } from "@engine/abilities/AbilityAmount";
import { AbilityPart_SlateValue } from "./AbilityPart_SlateValue";

export abstract class AbilityPart_Arithmetic extends AbilityPart_SlateValue {
    value: AbilityAmount;
    rounding?: Rounding;

    protected abstract calculate(): number | undefined;

    protected values() {
        const result = this.calculate();
        return result === undefined ? [] : [result];
    }
}
