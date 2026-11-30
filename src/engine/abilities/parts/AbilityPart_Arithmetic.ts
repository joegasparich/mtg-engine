import { type AbilityAmount,resolveAbilityAmount } from "@engine/abilities";
import { AbilityPart_Effect } from "./effect/AbilityPart_Effect";

export enum Rounding {
    Up = "Up",
    Down = "Down",
}

export abstract class AbilityPart_Arithmetic extends AbilityPart_Effect {
    value: AbilityAmount;
    rounding?: Rounding;
    saveAs: string;
    outSignal?: string;

    protected abstract calculate(value: number): number;

    perform() {
        const value = resolveAbilityAmount(this.value, this.ability);
        let result = value === undefined ? NaN : this.calculate(value);
        // CR 107.1a: An instruction that can produce a fraction specifies how to round it.
        if (this.rounding === Rounding.Up) result = Math.ceil(result);
        if (this.rounding === Rounding.Down) result = Math.floor(result);
        this.ability.slate[this.saveAs] = Number.isSafeInteger(result) ? [result] : [];
        if (this.outSignal)
            this.ability.fireSignal(this.outSignal);
    }
}
