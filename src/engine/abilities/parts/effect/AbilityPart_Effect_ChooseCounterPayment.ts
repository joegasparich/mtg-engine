import { counterRemovalCost } from "@engine/abilities/CounterRemovalCost";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { CounterKind } from "@engine/Counters";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { OptionalDecision } from "@engine/events/GameEvent_ResolutionChoice";
import gameEventManager from "@engine/events/GameEventManager";
import { game } from "@engine/Game";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_ChooseCounterPayment extends AbilityPart_Effect {
    kind: CounterKind;
    amount = 1;
    onPaySignal: string;

    perform(effect: OneShotEffect) {
        const { ability, kind, amount } = this;
        const { source } = ability;
        const player = ability.controller ?? source.controller;
        const payment = () => counterRemovalCost(source, kind, amount, effect);
        const preview = payment();
        if (!player || !preview || !gameEventManager.checkEvent(preview)) return;

        const label = amount === 1 ? `a ${kind} counter` : `${amount} ${kind} counters`;
        game.requestOptionalChoice({ player, sourceName: source.name, prompt: `Remove ${label} from ${source.name}?`,
            acceptLabel: `Remove ${label}`, declineLabel: "Decline" }, decision => {
            if (decision !== OptionalDecision.Accept) return;
            const cost = payment();
            if (!cost || !gameEventManager.checkEvent(cost)) return;
            // CR 118.12: Choosing to pay the legal cost satisfies "if you do", including when payment is replaced.
            effect.performImmediate(cost);
            effect.continueResolution(() => ability.fireSignal(this.onPaySignal));
        });
    }
}
