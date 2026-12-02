import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_CheckLandSubtypeBlockRestriction } from "@engine/events/GameEvent_CardInteractionChecks";
import type { BasicLandType,NonbasicLandType } from "~/defs";
import { AbilityPart_RuleEffect } from "./AbilityPart_RuleEffect";

@RegisterAbilityPart
export class AbilityPart_IgnoreLandwalk extends AbilityPart_RuleEffect {
    landType: BasicLandType | NonbasicLandType;

    protected rule(): ContinuousEffect {
        // CR 609.4: Ignore the matching landwalk blocking restriction without removing the ability.
        return { kind: ContinuousEffectKind.EventCheck,
            check: check => check.removeWhere(event => event instanceof GameEvent_CheckLandSubtypeBlockRestriction
                && event.landType === this.landType),
        };
    }
}
