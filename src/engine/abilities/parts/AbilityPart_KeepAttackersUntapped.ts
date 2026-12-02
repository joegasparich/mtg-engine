import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_TapAttacker } from "@engine/events/GameEvent_TapCard";
import { Permanent } from "@engine/GameObject";
import { Battlefield } from "@engine/Zone";
import { AbilityPart_RuleEffect } from "./AbilityPart_RuleEffect";

@RegisterAbilityPart
export class AbilityPart_KeepAttackersUntapped extends AbilityPart_RuleEffect {
    protected rule(): ContinuousEffect | undefined {
        const { source, controller } = this.ability;
        if (!(source instanceof Permanent)) return;
        return { kind: ContinuousEffectKind.EventCheck, check: check => check.removeWhere(event =>
            event instanceof GameEvent_TapAttacker && event.permanent.controller === controller
            && source.zone instanceof Battlefield && !source.tapped) };
    }
}
