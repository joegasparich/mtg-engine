import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { type CombatDeclarationKind,GameEvent_CheckCombatDeclarationLimit } from "@engine/events/GameEvent_CardInteractionChecks";
import { AbilityPart_RuleEffect } from "./AbilityPart_RuleEffect";

@RegisterAbilityPart
export class AbilityPart_CombatCreatureLimit extends AbilityPart_RuleEffect {
    kind: CombatDeclarationKind;
    maximum: number;

    protected rule(): ContinuousEffect {
        return {
            kind: ContinuousEffectKind.EventCheck,
            check: ({ events }) => {
                // CR 508.1c and 509.1b: Every applicable declaration restriction must hold.
                for (const event of events) {
                    if (event instanceof GameEvent_CheckCombatDeclarationLimit && event.declaration === this.kind)
                        event.maxCreatures = Math.min(event.maxCreatures, this.maximum);
                }
            },
        };
    }
}
