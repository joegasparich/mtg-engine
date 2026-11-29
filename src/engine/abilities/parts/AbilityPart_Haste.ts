import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_CheckSummoningSickness } from "@engine/events/GameEvent_CardInteractionChecks";
import { AbilityPart_ContinuousEffect } from "./AbilityPart_ContinuousEffect";

@RegisterAbilityPart
export class AbilityPart_Haste extends AbilityPart_ContinuousEffect {
    protected getContinuousEffect(): ContinuousEffect {
        // CR 702.10b–c: This creature can attack and pay tap costs immediately.
        return {
            kind: ContinuousEffectKind.EventCheck,
            check: check => check.removeWhere(event => event instanceof GameEvent_CheckSummoningSickness
                && event.creature === this.ability.source),
        };
    }
}
