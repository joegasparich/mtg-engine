import { observeResult } from "@engine/ActionResult";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { CounterKind,CounterOperation } from "@engine/Counters";
import { type OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_SacrificePermanent } from "@engine/events/GameEvent_ChangeCardZone";
import { GameEvent_ChangeCounters } from "@engine/events/GameEvent_ChangeCounters";
import gameEventManager from "@engine/events/GameEventManager";
import { Permanent } from "@engine/GameObject";
import { Battlefield } from "@engine/Zone";
import { Keyword } from "~/defs";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Cocoon extends AbilityPart_Effect {
    perform(effect: OneShotEffect) {
        const { source } = this.ability;
        if (!(source instanceof Permanent)) return;
        const enchanted = source.attachedTo;
        const attempt = new GameEvent_ChangeCounters(source, CounterKind.Pupa, CounterOperation.Remove, 1);
        if (source.zone instanceof Battlefield && (source.counters.get(CounterKind.Pupa) ?? 0) > 0
            && gameEventManager.checkEvent(attempt)) {
            attempt.effect = effect;
            observeResult(gameEventManager.performForPayment(attempt), removed => {
                if (!removed) this.hatch(effect, source, enchanted);
            });
            return;
        }
        this.hatch(effect, source, enchanted);
    }

    private hatch(effect: OneShotEffect, source: Permanent, enchanted: Permanent["attachedTo"]) {
        // CR 608.2h: The Aura's last known attachment still identifies the creature.
        effect.emit(new GameEvent_SacrificePermanent(this.ability.controller, source));
        if (enchanted instanceof Permanent && enchanted.zone instanceof Battlefield) {
            effect.emit(new GameEvent_ChangeCounters(enchanted, CounterKind.PlusOnePlusOne, CounterOperation.Put, 1));
            enchanted.grantAbility({ keyword: Keyword.Flying, parts: {} }, source);
        }
    }
}
