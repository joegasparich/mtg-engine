import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_DealDamage } from "@engine/events/GameEvent_DealDamage";
import { GameEvent_GainLife } from "@engine/events/GameEvent_GainLife";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import Player from "@engine/Player";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_SyphonSoul extends AbilityPart_Effect {
    playersFrom: GrammarKey;

    perform(effect: OneShotEffect) {
        const { ability } = this;
        const controller = resolveAbilityGrammar("CONTROLLER", ability) ?? ability.source.controller;
        const targets = ability.readSlateValues(this.playersFrom).filter((player): player is Player => player instanceof Player);
        if (!(controller instanceof Player) || !targets.length) return;

        let damage = 0;
        const stop = gameEventManager.records.on(GameRecordType.DamageDealt, record => {
            if (record.cause.effect === effect) damage += record.amount;
        });
        effect.performSimultaneous(targets.map(player => new GameEvent_DealDamage(ability.source, player, 2)));
        effect.continueResolution(() => {
            stop();
            if (damage) effect.emit(new GameEvent_GainLife(controller, damage));
        });
    }
}
