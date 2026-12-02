import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_DestroyPermanent } from "@engine/events/GameEvent_ChangeCardZone";
import { GameEvent_CheckCombatDamageAssignment } from "@engine/events/GameEvent_CombatDamageChoice";
import gameEventManager from "@engine/events/GameEventManager";
import { OptionalDecision } from "@engine/events/GameEvent_ResolutionChoice";
import { ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { game } from "@engine/Game";
import { Permanent } from "@engine/GameObject";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_FloralSpuzzem extends AbilityPart_Effect {
    perform(effect: OneShotEffect) {
        const { controller,source } = this.ability;
        const [target] = this.ability.readSlateValues("TARGET");
        if (!(target instanceof Permanent)) return;
        game.requestOptionalChoice({ player: controller, sourceName: source.name, prompt: `Destroy ${target.name}?`,
            acceptLabel: "Destroy artifact", declineLabel: "Decline" }, decision => {
            if (decision !== OptionalDecision.Accept) return;
            // CR 118.12: Choosing the action satisfies “if you do” even if destruction is replaced.
            effect.emit(new GameEvent_DestroyPermanent(target));
            gameEventManager.startContinuousUntilEndOfTurn(this.ability, {
                kind: ContinuousEffectKind.EventCheck,
                check: check => check.removeWhere(event => event instanceof GameEvent_CheckCombatDamageAssignment && event.source === source),
            });
        });
    }
}
