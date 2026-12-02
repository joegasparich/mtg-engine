import { type AbilityAmount,resolveAbilityAmount } from "@engine/abilities/AbilityAmount";
import { EffectDuration } from "@engine/abilities/EffectDuration";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { CombatManager } from "@engine/CombatManager";
import { statModifier } from "@engine/effects/PowerToughness";
import { AbilityPart_PermanentEffect } from "./AbilityPart_PermanentEffect";

@RegisterAbilityPart
export class AbilityPart_Rampage extends AbilityPart_PermanentEffect {
    amount: AbilityAmount;
    permanentsFrom = "THIS";
    duration = EffectDuration.UntilEndOfTurn;

    protected layerChanges() {
        // CR 702.23b: Count the blockers when the trigger resolves and fix the bonus.
        const blockers = [...CombatManager.blockRelationships()].filter(([, attacker]) => attacker === this.ability.source).length;
        const bonus = Math.max(0, blockers - 1) * (resolveAbilityAmount(this.amount, this.ability) ?? 0);
        return bonus ? [statModifier(() => [bonus, bonus])] : [];
    }
}
