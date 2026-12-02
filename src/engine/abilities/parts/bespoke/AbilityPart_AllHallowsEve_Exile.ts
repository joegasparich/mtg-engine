import { RegisterAbilityPart } from "@engine/abilities/registry";
import { CounterKind,CounterOperation } from "@engine/Counters";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_ChangeCardZone } from "@engine/events/GameEvent_ChangeCardZone";
import { GameEvent_ChangeCounters } from "@engine/events/GameEvent_ChangeCounters";
import { game } from "@engine/Game";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_AllHallowsEve_Exile extends AbilityPart_Effect {
    perform(effect: OneShotEffect) {
        const move = new GameEvent_ChangeCardZone(this.ability.source, game.exile);
        effect.emit(move);
        effect.continueResolution(() => {
            if (move.newObject?.zone === game.exile)
                effect.emit(new GameEvent_ChangeCounters(move.newObject, CounterKind.Scream, CounterOperation.Put, 2));
        });
    }
}
