import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_DrawGame } from "@engine/events/GameEvent_DrawGame";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_DrawGame extends AbilityPart_Effect {
    perform(effect: OneShotEffect) {
        effect.emit(new GameEvent_DrawGame());
    }
}
