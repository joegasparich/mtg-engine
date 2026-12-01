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
            playerOrdered: check => {
                const event = check.event;
                if (event instanceof GameEvent_GainLife && event.canGainLife && event.player === this.ability.source.controller)
                    check.replace(new GameEvent_DrawCards(event.player, event.amount),
                        { player: event.player, label: `Draw ${event.amount} cards with ${this.ability.source.logName}` });
            },
        };
    }
}
