import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { Permanent } from "@engine/GameObject";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_BloodLust extends AbilityPart_Effect {
    target: GrammarKey;
    saveAs: GrammarKey;
    outSignal: string;

    perform() {
        const target = resolveAbilityGrammar(this.target, this.ability);
        if (!(target instanceof Permanent)) return;
        this.ability.slate[this.saveAs] = [-Math.min(4, Math.max(0, target.toughness - 1))];
        this.ability.fireSignal(this.outSignal);
    }
}
