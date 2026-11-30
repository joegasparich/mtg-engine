import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { type CounterKind,CounterOperation } from "@engine/Counters";
import { GameEvent_ChangeCounters } from "@engine/events/GameEvent_ChangeCounters";
import { CardObject } from "@engine/GameObject";
import Player from "@engine/Player";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_ChangeCounters extends AbilityPart_Effect {
    recipient: GrammarKey;
    kind: CounterKind;
    operation = CounterOperation.Put;
    amount: number | GrammarKey = 1;

    perform(effect: OneShotEffect) {
        const holder = resolveAbilityGrammar(this.recipient, this.ability);
        const amount = typeof this.amount === "number" ? this.amount : resolveAbilityGrammar(this.amount, this.ability);
        if ((holder instanceof CardObject || holder instanceof Player) && typeof amount === "number" && amount > 0)
            effect.emit(new GameEvent_ChangeCounters(holder, this.kind, this.operation, amount));
    }
}
