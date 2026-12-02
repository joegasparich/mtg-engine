import { resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_AddMana } from "@engine/events/GameEvent_AddMana";
import { GameEvent_TapCard } from "@engine/events/GameEvent_TapCard";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import { Permanent } from "@engine/GameObject";
import { ManaUtility } from "@engine/mana";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_EnergyTap extends AbilityPart_Effect {
    perform(effect: OneShotEffect) {
        const creature = resolveAbilityGrammar("CREATURE", this.ability);
        const controller = this.ability.controller ?? this.ability.source.controller;
        if (!(creature instanceof Permanent) || !controller || creature.tapped) return;

        const tap = new GameEvent_TapCard(creature);
        // CR 118.12: Add mana only if the instructed tap actually happened.
        let tapped = false;
        const stop = gameEventManager.records.on(GameRecordType.BecomesTapped, () => { tapped = true; }, {
            matches: record => record.permanent === creature,
        });
        effect.emit(tap);
        effect.continueResolution(() => {
            stop();
            const count = ManaUtility.getManaValue(creature.cost);
            if (tapped && count > 0) effect.performImmediate(new GameEvent_AddMana(controller, [0, 0, 0, 0, 0, count]));
        });
    }
}
