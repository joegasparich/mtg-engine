import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_Counter } from "@engine/events/GameEvent_Counter";
import { Spell,StackAbility } from "@engine/GameObject";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_Counter extends AbilityPart_Effect {
    target: GrammarKey;
    outSignal?: string;

    perform(effect: OneShotEffect) {
        const target = resolveAbilityGrammar(this.target, this.ability);
        if (!(target instanceof Spell || target instanceof StackAbility)) return;
        const counter = new GameEvent_Counter(target);
        if (this.outSignal) counter.then(() => this.ability.fireSignal(this.outSignal));
        effect.emit(counter);
    }
}
