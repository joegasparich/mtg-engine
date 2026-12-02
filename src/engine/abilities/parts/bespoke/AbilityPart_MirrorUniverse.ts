import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_GainLife } from "@engine/events/GameEvent_GainLife";
import gameEventManager from "@engine/events/GameEventManager";
import Player from "@engine/Player";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_MirrorUniverse extends AbilityPart_Effect {
    perform(effect: OneShotEffect) {
        const { ability } = this;
        const [target] = ability.readSlateValues("TARGET");
        if (!(target instanceof Player)) return;
        const difference = ability.controller.life - target.life;
        if (!difference) return;
        const [loser, gainer] = difference > 0 ? [ability.controller, target] : [target, ability.controller];
        // CR 701.10c: An exchange of life totals is life gain and life loss.
        const gain = new GameEvent_GainLife(gainer, Math.abs(difference));
        if (!gameEventManager.checkEvent(gain)) return;
        loser.life -= Math.abs(difference);
        effect.emit(gain);
    }
}
