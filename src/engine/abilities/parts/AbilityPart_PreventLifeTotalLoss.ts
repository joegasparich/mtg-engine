import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_LoseGame,GameLossReason } from "@engine/events/GameEvent_LoseGame";
import { AbilityPart_ContinuousEffect } from "./AbilityPart_ContinuousEffect";

@RegisterAbilityPart
export class AbilityPart_PreventLifeTotalLoss extends AbilityPart_ContinuousEffect {
    protected getContinuousEffect(): ContinuousEffect {
        return {
            kind: ContinuousEffectKind.EventCheck,
            check: check => check.removeWhere(event => event instanceof GameEvent_LoseGame
                && event.player === this.ability.source.controller && event.reason === GameLossReason.LifeTotal),
        };
    }
}
