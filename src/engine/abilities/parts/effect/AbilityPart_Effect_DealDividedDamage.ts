import type { GrammarKey } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_DealDamage } from "@engine/events/GameEvent_DealDamage";
import { Permanent } from "@engine/GameObject";
import Player from "@engine/Player";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_DealDividedDamage extends AbilityPart_Effect {
    targetsFrom: GrammarKey;
    divisionFrom: GrammarKey;

    perform(effect: OneShotEffect) {
        const targets = this.ability.readSlateValues(this.targetsFrom);
        const division = this.ability.readSlateValues(this.divisionFrom);
        const hits = targets.flatMap((target, index) => {
            const amount = division[index];
            return (target instanceof Player || target instanceof Permanent) && typeof amount === "number" && amount > 0
                ? [new GameEvent_DealDamage(this.ability.source, target, amount)] : [];
        });
        if (hits.length) effect.performSimultaneous(hits);
    }
}
