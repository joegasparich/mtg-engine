import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_CheckTarget } from "@engine/events/GameEvent_CardInteractionChecks";
import { AbilityPart_ContinuousEffect } from "./AbilityPart_ContinuousEffect";

@RegisterAbilityPart
export class AbilityPart_Shroud extends AbilityPart_ContinuousEffect {
    protected getContinuousEffect(): ContinuousEffect {
        // CR 702.18a: Shroud prevents targeting by any spell or ability.
        return { kind: ContinuousEffectKind.EventCheck, check: check => check.removeWhere(event =>
            event instanceof GameEvent_CheckTarget && event.target === this.ability.source) };
    }
}
