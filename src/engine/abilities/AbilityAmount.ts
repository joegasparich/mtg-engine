import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import type { Ability } from "./Ability";

export enum Rounding {
    Up = "Up",
    Down = "Down",
}

export type AbilityAmount = number | GrammarKey | { countFrom: GrammarKey };

export function roundAbilityAmount(value: number, rounding?: Rounding): number | undefined {
    // CR 107.1a: An instruction that can produce a fraction specifies how to round it.
    if (rounding === Rounding.Up) value = Math.ceil(value);
    if (rounding === Rounding.Down) value = Math.floor(value);
    return Number.isSafeInteger(value) ? value : undefined;
}

export function resolveAbilityAmount(amount: AbilityAmount, ability: Ability): number | undefined {
    if (typeof amount === "number") return amount;
    if (typeof amount === "string") {
        const value = resolveAbilityGrammar(amount, ability);
        return typeof value === "number" ? value : undefined;
    }
    return ability.readSlateValues(amount.countFrom).length;
}
