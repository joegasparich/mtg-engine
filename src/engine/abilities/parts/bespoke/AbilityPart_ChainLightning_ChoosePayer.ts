import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { Permanent } from "@engine/GameObject";
import Player from "@engine/Player";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_ChainLightning_ChoosePayer extends AbilityPart_Effect {
    target: GrammarKey;
    saveAs: GrammarKey;

    perform() {
        const target = resolveAbilityGrammar(this.target, this.ability);
        const player = target instanceof Player ? target : target instanceof Permanent ? target.controller : undefined;
        this.ability.slate[this.saveAs] = player ? [player] : [];
    }
}
