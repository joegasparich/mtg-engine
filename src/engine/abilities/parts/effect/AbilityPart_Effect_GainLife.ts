import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { type AbilityAmount,resolveAbilityAmount } from "@engine/abilities/AbilityAmount";
import { GameEvent_GainLife } from "@engine/events/GameEvent_GainLife";
import Player from "@engine/Player";
import { type GrammarKey,resolveAbilityGrammar } from "../../index";
import { RegisterAbilityPart } from "../../registry";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_GainLife extends AbilityPart_Effect {
    amount: AbilityAmount;
    target: GrammarKey;
    outSignal?: string;

    perform(effect: OneShotEffect) {
        const player = resolveAbilityGrammar(this.target, this.ability);
        const amount = resolveAbilityAmount(this.amount, this.ability);

        if (player instanceof Player && typeof amount === "number")
            effect.performImmediate(new GameEvent_GainLife(player, amount));
        if (this.outSignal)
            effect.continueResolution(() => this.ability.fireSignal(this.outSignal));
    }
}
