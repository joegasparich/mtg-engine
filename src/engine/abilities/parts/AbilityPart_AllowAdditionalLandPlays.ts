import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_CheckLandPlayLimit } from "@engine/events/GameEvent_CheckLandPlayLimit";
import { AbilityPart_RuleEffect } from "./AbilityPart_RuleEffect";

@RegisterAbilityPart
export class AbilityPart_AllowAdditionalLandPlays extends AbilityPart_RuleEffect {
    amount = Infinity;

    protected rule(): ContinuousEffect {
        const player = this.reference("THIS.controller");
        return { kind: ContinuousEffectKind.EventCheck, check: ({ events }) => {
            for (const event of events)
                if (event instanceof GameEvent_CheckLandPlayLimit && event.player === player())
                    event.limit += this.amount;
        } };
    }
}
