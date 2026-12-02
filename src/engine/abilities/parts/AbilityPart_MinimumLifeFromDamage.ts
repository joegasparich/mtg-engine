import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_DamageLifeLoss } from "@engine/events/GameEventManager";
import { AbilityPart_RuleEffect } from "./AbilityPart_RuleEffect";

@RegisterAbilityPart
export class AbilityPart_MinimumLifeFromDamage extends AbilityPart_RuleEffect {
    minimum: number;

    protected rule(): ContinuousEffect {
        return { kind: ContinuousEffectKind.EventCheck, check: check => {
            for (const event of check.events) {
                if (!(event instanceof GameEvent_DamageLifeLoss) || event.player !== this.ability.source.controller)
                    continue;

                // CR 120.4c–d: Change the life-loss result after prevention and redirection, leaving damage dealt intact.
                const lifeBeforeLoss = event.player.life + event.simultaneousLifeGain;
                const maximumLoss = lifeBeforeLoss - this.minimum;
                if (maximumLoss >= 0 && maximumLoss < event.amount)
                    check.replace(event, event.withAmount(maximumLoss));
            }
        } };
    }
}
