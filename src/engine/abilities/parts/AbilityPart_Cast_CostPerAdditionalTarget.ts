import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_CheckManaCost,ManaCostAction } from "@engine/events/GameEvent_CheckManaCost";
import { ManaColour } from "@engine/mana";
import { ZoneKind } from "@engine/Zone";
import { AbilityPart_ContinuousEffect } from "./AbilityPart_ContinuousEffect";

@RegisterAbilityPart
export class AbilityPart_Cast_CostPerAdditionalTarget extends AbilityPart_ContinuousEffect {
    protected override readonly activeZone = ZoneKind.Hand;
    generic: number;

    protected getContinuousEffect(): ContinuousEffect {
        return {
            kind: ContinuousEffectKind.EventCheck,
            check: ({ events }) => {
                for (const event of events) {
                    if (event instanceof GameEvent_CheckManaCost && event.action === ManaCostAction.CastSpell
                        && event.source === this.ability.source && event.targetCount > 1)
                        event.cost[ManaColour.Generic] += (event.targetCount - 1) * this.generic;
                }
            },
        };
    }
}
