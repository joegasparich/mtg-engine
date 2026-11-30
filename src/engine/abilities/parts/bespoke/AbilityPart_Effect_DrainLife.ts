import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { canReceiveDamage,GameEvent_DealDamage } from "@engine/events/GameEvent_DealDamage";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import Player from "@engine/Player";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_DrainLife extends AbilityPart_Effect {
    target: GrammarKey;
    saveAs: string;
    outSignal: string;

    perform(effect: OneShotEffect) {
        const target = resolveAbilityGrammar(this.target, this.ability);
        const source = this.ability.source;
        if (!canReceiveDamage(target) || !source.chosenX)
            return;

        const lifeBeforeDamage = target instanceof Player ? target.life : undefined;
        let dealt = 0;
        // CR 120.4b, 615.6: Count the portions that survive redirection and prevention.
        const stop = gameEventManager.records.on(GameRecordType.DamageDealt, hit => {
            dealt += hit.amount;
        }, { matches: hit => hit.cause.effect === effect });
        effect.emit(new GameEvent_DealDamage(source, target, source.chosenX));
        effect.continueResolution(() => {
            stop();
            // CR 608.2h: Read creature toughness when applying the life-gain instruction.
            const cap = target instanceof Player ? lifeBeforeDamage : target.toughness;
            this.ability.slate[this.saveAs] = [Math.min(dealt, cap)];
            this.ability.fireSignal(this.outSignal);
        });
    }
}
