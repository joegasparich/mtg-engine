import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_GainLife } from "@engine/events/GameEvent_GainLife";
import Player from "@engine/Player";
import { type GrammarKey,resolveAbilityGrammar } from "../../index";
import { RegisterAbilityPart } from "../../registry";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_GainLife extends AbilityPart_Effect {
    amount: number | GrammarKey;
    target: GrammarKey;
    outSignal?: string;

    perform(effect: OneShotEffect) {
        const player = resolveAbilityGrammar(this.target, this.ability);
        const amount = typeof this.amount === "string" ? this.ability.slate[this.amount]?.[0] : this.amount;

        if (player instanceof Player && typeof amount === "number")
            effect.performImmediate(new GameEvent_GainLife(player, amount));
        if (this.outSignal)
            effect.continueResolution(() => this.ability.fireSignal(this.outSignal));
    }
}
