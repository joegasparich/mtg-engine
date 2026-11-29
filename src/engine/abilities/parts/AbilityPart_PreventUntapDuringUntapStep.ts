import { RegisterAbilityPart } from "@engine/abilities/registry";
import { getObjectsFromSlateInZones } from "@engine/abilities/ZoneSelection";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_UntapCard } from "@engine/events/GameEvent_UntapCard";
import { game } from "@engine/Game";
import { StepIndex } from "@engine/Step";
import { Battlefield } from "@engine/Zone";
import { AbilityPart_ContinuousEffect } from "./AbilityPart_ContinuousEffect";

@RegisterAbilityPart
export class AbilityPart_PreventUntapDuringUntapStep extends AbilityPart_ContinuousEffect {
    permanentsFrom: string;

    protected getContinuousEffect(): ContinuousEffect {
        // 502.3: Effects can keep individual permanents tapped during their controller's untap step.
        return {
            kind: ContinuousEffectKind.EventCheck,
            check: check => check.removeWhere(event => event instanceof GameEvent_UntapCard
                && game.currentStepIndex === StepIndex.Untap && event.permanent.controller === game.currentTurnPlayer()
                && getObjectsFromSlateInZones(this.ability, this.permanentsFrom, Battlefield).includes(event.permanent)),
        };
    }
}
