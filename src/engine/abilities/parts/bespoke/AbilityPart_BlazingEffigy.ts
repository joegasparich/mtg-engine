import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_DealDamage } from "@engine/events/GameEvent_DealDamage";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import { Permanent } from "@engine/GameObject";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_BlazingEffigy extends AbilityPart_Effect {
    target: GrammarKey;

    perform(effect: OneShotEffect) {
        const recipient = resolveAbilityGrammar(this.target, this.ability);
        if (!(recipient instanceof Permanent)) return;
        const { source } = this.ability;
        // CR 120.8, 608.2h: Count only damage actually dealt to this rules object.
        const amount = gameEventManager.records.thisTurn(GameRecordType.DamageDealt)
            .filter(record => record.recipient === source && record.source !== source && record.sourceName === "Blazing Effigy")
            .reduce((sum, record) => sum + record.amount, 3);
        effect.emit(new GameEvent_DealDamage(source, recipient, amount));
    }
}
