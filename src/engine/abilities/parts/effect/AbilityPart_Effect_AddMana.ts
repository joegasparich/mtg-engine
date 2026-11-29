import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_AddMana } from "@engine/events/GameEvent_AddMana";
import Player from "@engine/Player";
import { type ManaAmount,ManaColour,ManaUtility } from "@engine/mana";
import { isCardColour } from "~/defs";
import { GrammarKey,resolveAbilityGrammar } from "../..";
import { RegisterAbilityPart } from "../../registry";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

function isManaAmount(value: unknown): value is Readonly<ManaAmount> {
    return Array.isArray(value) && value.length === ManaColour.Generic
        && value.every(amount => Number.isSafeInteger(amount) && amount >= 0);
}

@RegisterAbilityPart
export class AbilityPart_Effect_AddMana extends AbilityPart_Effect {
    target: GrammarKey;
    mana = "";
    manaFrom?: GrammarKey;
    colourFrom?: GrammarKey;
    amount: number | GrammarKey = 1;

    getMana(): Readonly<ManaAmount> | undefined {
        const amount = typeof this.amount === "number" ? this.amount : resolveAbilityGrammar(this.amount, this.ability);
        if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount <= 0)
            return;

        let mana: Readonly<ManaAmount>;
        if (this.manaFrom) {
            const stored = this.ability.slate[this.manaFrom]?.[0];
            if (!isManaAmount(stored))
                return;
            mana = stored;
        } else if (this.colourFrom) {
            const colour = resolveAbilityGrammar(this.colourFrom, this.ability);
            if (!isCardColour(colour))
                return;
            const chosen: ManaAmount = [0, 0, 0, 0, 0, 0];
            chosen[ManaColour[colour]] = amount;
            return chosen;
        } else {
            mana = ManaUtility.parseManaString<ManaAmount>(this.mana);
        }
        if (amount === 1) return mana;
        const scaled: ManaAmount = [0, 0, 0, 0, 0, 0];
        for (let i = 0; i < scaled.length; i++)
            scaled[i] = mana[i] * amount;
        return scaled;
    }

    perform(effect: OneShotEffect) {
        const player = resolveAbilityGrammar(this.target, this.ability);
        const mana = this.getMana();
        if (player instanceof Player && mana)
            effect.performImmediate(new GameEvent_AddMana(player, mana));
    }
}
