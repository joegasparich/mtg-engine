import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_CheckMaximumHandSize } from "@engine/events/GameEvent_Step";
import { AbilityPart_RuleEffect } from "./AbilityPart_RuleEffect";

@RegisterAbilityPart
export class AbilityPart_NoMaximumHandSize extends AbilityPart_RuleEffect {
    protected rule(): ContinuousEffect {
        const player = this.reference("THIS.controller");
        return { kind: ContinuousEffectKind.EventCheck, check: ({ events }) => {
            for (const event of events)
                if (event instanceof GameEvent_CheckMaximumHandSize && event.player === player())
                    event.limit = Infinity;
        } };
    }
}
