import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_DestroyPermanent } from "@engine/events/GameEvent_ChangeCardZone";
import { GameEvent_RegeneratePermanent } from "@engine/events/GameEvent_RegeneratePermanent";
import { Permanent } from "@engine/GameObject";
import { AbilityPart_ContinuousEffect } from "./AbilityPart_ContinuousEffect";

@RegisterAbilityPart
export class AbilityPart_RegenerateOnDestruction extends AbilityPart_ContinuousEffect {
    protected getContinuousEffect(): ContinuousEffect {
        const permanent = this.ability.source;
        if (!(permanent instanceof Permanent)) return;
        // CR 614.8: A static regeneration ability replaces each destruction directly.
        return { kind: ContinuousEffectKind.EventCheck, playerOrdered: check => {
            if (check.event instanceof GameEvent_DestroyPermanent && check.event.permanent === permanent
                && check.event.destructionOptions?.canRegenerate !== false)
                check.replace(new GameEvent_RegeneratePermanent(permanent), {
                    player: permanent.controller, label: `Regenerate ${permanent.logName}`,
                });
        } };
    }
}
