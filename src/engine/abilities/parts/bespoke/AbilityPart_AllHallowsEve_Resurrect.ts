import { RegisterAbilityPart } from "@engine/abilities/registry";
import { CounterKind,CounterOperation } from "@engine/Counters";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_ChangeCardZone } from "@engine/events/GameEvent_ChangeCardZone";
import { GameEvent_ChangeCounters } from "@engine/events/GameEvent_ChangeCounters";
import { game } from "@engine/Game";
import { CardType } from "~/defs";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_AllHallowsEve_Resurrect extends AbilityPart_Effect {
    meetsCondition() {
        const { source } = this.ability;
        return source.zone === game.exile && (source.counters.get(CounterKind.Scream) ?? 0) > 0;
    }

    perform(effect: OneShotEffect) {
        if (!this.meetsCondition()) return;
        const { source } = this.ability;
        effect.emit(new GameEvent_ChangeCounters(source, CounterKind.Scream, CounterOperation.Remove, 1));
        effect.continueResolution(() => {
            if (source.counters.has(CounterKind.Scream)) return;
            effect.emit(new GameEvent_ChangeCardZone(source, source.owner.graveyard));
            effect.continueResolution(() => {
                const creatures = game.remainingPlayers.flatMap(player => player.graveyard.objects
                    .filter(card => card.hasType(CardType.Creature))
                    .map(card => new GameEvent_ChangeCardZone(card, player.battlefield, { controller: player, putOntoBattlefieldBy: player })));
                effect.performSimultaneous(creatures);
            });
        });
    }
}
