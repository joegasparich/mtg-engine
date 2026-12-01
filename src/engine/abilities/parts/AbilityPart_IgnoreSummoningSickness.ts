import { RegisterAbilityPart } from "@engine/abilities/registry";
import { getObjectsFromSlateInZones } from "@engine/abilities/ZoneSelection";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_CheckSummoningSickness,type SummoningSicknessAction } from "@engine/events/GameEvent_CardInteractionChecks";
import { Battlefield } from "@engine/Zone";
import { AbilityPart_ContinuousEffect } from "./AbilityPart_ContinuousEffect";

@RegisterAbilityPart
export class AbilityPart_IgnoreSummoningSickness extends AbilityPart_ContinuousEffect {
    permanentsFrom: string;
    action?: SummoningSicknessAction;

    protected getContinuousEffect(): ContinuousEffect {
        // CR 609.4, 702.10b–c: An "as though" permission can apply to just one use of haste.
        return {
            kind: ContinuousEffectKind.EventCheck,
            check: check => check.removeWhere(event => event instanceof GameEvent_CheckSummoningSickness
                && (!this.action || this.action === event.action)
                && getObjectsFromSlateInZones(this.ability, this.permanentsFrom, Battlefield).includes(event.creature)),
        };
    }
}
