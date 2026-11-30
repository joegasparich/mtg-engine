import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { type ComparisonOperator,matchesComparison } from "@engine/abilities/NumericComparison";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { AbilityPart_Effect } from "./effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_CompareValue extends AbilityPart_Effect {
    value: GrammarKey;
    operator: ComparisonOperator;
    compareTo: number | GrammarKey;
    outSignal: string;

    perform() {
        const value = resolveAbilityGrammar(this.value, this.ability);
        if (matchesComparison(value, this))
            this.ability.fireSignal(this.outSignal);
    }
}
