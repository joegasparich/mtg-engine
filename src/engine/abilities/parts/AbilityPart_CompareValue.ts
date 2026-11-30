import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { AbilityPart_Effect } from "./effect/AbilityPart_Effect";

export enum ComparisonOperator {
    LessThan = "<",
    GreaterThan = ">",
    EqualTo = "=",
}

const comparisons: Record<ComparisonOperator, (value: number, other: number) => boolean> = {
    [ComparisonOperator.LessThan]: (value, other) => value < other,
    [ComparisonOperator.GreaterThan]: (value, other) => value > other,
    [ComparisonOperator.EqualTo]: (value, other) => value === other,
};

@RegisterAbilityPart
export class AbilityPart_CompareValue extends AbilityPart_Effect {
    value: GrammarKey;
    operator: ComparisonOperator;
    compareTo: number | GrammarKey;
    outSignal: string;

    perform() {
        const value = resolveAbilityGrammar(this.value, this.ability);
        const other = typeof this.compareTo === "number" ? this.compareTo : resolveAbilityGrammar(this.compareTo, this.ability);
        if (typeof value === "number" && typeof other === "number" && comparisons[this.operator](value, other))
            this.ability.fireSignal(this.outSignal);
    }
}
