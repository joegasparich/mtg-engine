import { resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { DamagePreventionKind } from "@engine/effects/DamagePrevention";
import { ContinuousEffectKind,type OneShotEffect } from "@engine/effects/EffectSystem";
import { DamageKind } from "@engine/events/GameEvent_DealDamage";
import { GameEvent_TapCard } from "@engine/events/GameEvent_TapCard";
import { GameEvent_UntapCard } from "@engine/events/GameEvent_UntapCard";
import type { GameEvent_UntapForTurn } from "@engine/events/GameEvent_UntapForTurn";
import gameEventManager,{ GameEventType } from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import { game } from "@engine/Game";
import { Permanent } from "@engine/GameObject";
import { StepIndex } from "@engine/Step";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Telekinesis extends AbilityPart_Effect {
    perform(effect: OneShotEffect) {
        const creature = resolveAbilityGrammar("TARGET", this.ability);
        if (!(creature instanceof Permanent)) return;
        if (!creature.tapped) effect.emit(new GameEvent_TapCard(creature));

        gameEventManager.startContinuousUntilEndOfTurn(this.ability, { kind: ContinuousEffectKind.DamageEffect,
            rule: { kind: DamagePreventionKind.EveryHit, matches: hit => hit.source === creature && hit.damageKind === DamageKind.Combat },
        });
        const untapRestriction = gameEventManager.effects.startContinuous(this.ability, { kind: ContinuousEffectKind.EventCheck,
            check: check => check.removeWhere(event => event instanceof GameEvent_UntapCard && event.permanent === creature
                && game.currentStepIndex === StepIndex.Untap && game.currentTurnPlayer() === creature.controller),
        });
        let remaining = 2;
        // CR 611.2a: Count only untap steps that actually happen for the creature's current controller.
        const stopUntaps = gameEventManager.onGamePerformed<GameEvent_UntapForTurn>(GameEventType.UntapForTurn, () => {
            if (--remaining === 0) cleanup();
        }, { matches: event => event.player === creature.controller });
        const stopLeaving = gameEventManager.records.on(GameRecordType.ZoneChanged, cleanup, { matches: record => record.oldObject === creature });
        function cleanup() {
            stopUntaps();
            stopLeaving();
            untapRestriction();
        }
    }
}
