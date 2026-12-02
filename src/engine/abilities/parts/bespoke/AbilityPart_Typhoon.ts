import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_DealDamage } from "@engine/events/GameEvent_DealDamage";
import { game } from "@engine/Game";
import { type BasicLandType,CardType } from "~/defs";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Typhoon extends AbilityPart_Effect {
    landType: BasicLandType;

    perform(effect: OneShotEffect) {
        const { ability } = this;
        const opponents = game.opponentsOf(ability.controller);
        // CR 608.2f and 120.8: Calculate every amount and deal the damage simultaneously.
        const hits = opponents.flatMap(player => {
            const count = player.battlefield.objects.filter(permanent =>
                permanent.hasType(CardType.Land) && permanent.subtypes.includes(this.landType)).length;
            return count ? [new GameEvent_DealDamage(ability.source, player, count)] : [];
        });
        if (hits.length) effect.performSimultaneous(hits);
    }
}
