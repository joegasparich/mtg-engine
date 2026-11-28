import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { AbilityPart_Effect } from "./effect/AbilityPart_Effect";

export enum Rounding {
    Up = "Up",
    Down = "Down",
}

@RegisterAbilityPart
export class AbilityPart_Multiply extends AbilityPart_Effect {
    value: GrammarKey;
    factor: number;
    rounding?: Rounding;
    saveAs: string;
    outSignal?: string;

    perform() {
        const value = resolveAbilityGrammar(this.value, this.ability);
        let product = typeof value === "number" ? value * this.factor : NaN;
        // CR 107.1a: An instruction that can produce a fraction specifies how to round it.
        if (this.rounding === Rounding.Up) product = Math.ceil(product);
        if (this.rounding === Rounding.Down) product = Math.floor(product);
        this.ability.slate[this.saveAs] = Number.isSafeInteger(product) ? [product] : [];
        if (this.outSignal)
            this.ability.fireSignal(this.outSignal);
    }
}
