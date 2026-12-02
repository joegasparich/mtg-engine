import { EffectDuration } from "@engine/abilities/EffectDuration";
import gameEventManager,{ GameEventType } from "@engine/events/GameEventManager";
import { createDelayedAbility } from "@engine/abilities/createDelayedAbility";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { AbilityDef } from "~/defs";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_CreateDelayedAbility extends AbilityPart_Effect {
    delayedAbility: AbilityDef;
    duration?: EffectDuration.UntilEndOfTurn;
    recurring = false;
    passValues?: readonly string[];

    perform() {
        const stop = createDelayedAbility(this.ability, this.delayedAbility, this.passValues, this.recurring);
        if (this.duration === EffectDuration.UntilEndOfTurn)
            gameEventManager.onGamePerformed(GameEventType.Cleanup, stop, { once: true });
    }
}
