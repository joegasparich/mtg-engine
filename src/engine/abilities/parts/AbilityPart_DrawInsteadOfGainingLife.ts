import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_DrawCards } from "@engine/events/GameEvent_DrawCard";
import { GameEvent_GainLife } from "@engine/events/GameEvent_GainLife";
import { AbilityPart_ContinuousEffect } from "./AbilityPart_ContinuousEffect";

@RegisterAbilityPart
export class AbilityPart_DrawInsteadOfGainingLife extends AbilityPart_ContinuousEffect {
    protected getContinuousEffect(): ContinuousEffect {
        return {
            kind: ContinuousEffectKind.EventCheck,
            beforeCommit: true,
            check: check => {
                // CR 614.6: Once replaced, the gain no longer exists for another copy to replace.
                for (const event of check.events) {
                    if (event instanceof GameEvent_GainLife && event.canGainLife && event.player === this.ability.source.controller)
                        check.replace(event, new GameEvent_DrawCards(event.player, event.amount));
                }
            },
        };
    }
}
