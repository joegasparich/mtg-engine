import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_ChangeCardZone } from "@engine/events/GameEvent_ChangeCardZone";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import { CardObject } from "@engine/GameObject";
import { Graveyard } from "@engine/Zone";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_ReturnThenRecoverAura extends AbilityPart_Effect {
    card: GrammarKey;
    auraAs: GrammarKey;
    outSignal: string;

    perform(effect: OneShotEffect) {
        const creature = resolveAbilityGrammar(this.card, this.ability);
        if (!(creature instanceof CardObject) || !(creature.zone instanceof Graveyard)) return;

        const move = new GameEvent_ChangeCardZone(creature, creature.owner.hand);
        effect.emit(move);
        effect.continueResolution(() => {
            if (!move.newObject || move.newZone !== creature.owner.hand) return;
            const { source } = this.ability;
            // CR 400.7d: The delayed instruction can identify this Aura in the graveyard it just entered.
            const aura = gameEventManager.records.thisTurn(GameRecordType.ZoneChanged)
                .find(record => record.oldObject === source && record.newZone === source.owner.graveyard)?.newObject;
            this.ability.slate[this.auraAs] = aura?.zone instanceof Graveyard ? [aura] : [];
            this.ability.fireSignal(this.outSignal);
        });
    }
}
