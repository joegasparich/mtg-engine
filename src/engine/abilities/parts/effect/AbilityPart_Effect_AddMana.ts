import type { ManaOutput } from "@engine/abilities/Ability";
import { selectObjectsFromZone,type ZoneSelection } from "@engine/abilities/ZoneSelection";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_AddMana } from "@engine/events/GameEvent_AddMana";
import Player from "@engine/Player";
import { type ManaAmount,ManaColour,ManaUtility } from "@engine/mana";
import { isCardColour,type CardPredicate } from "~/defs";
import { GrammarKey,resolveAbilityGrammar } from "../..";
import { RegisterAbilityPart } from "../../registry";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_AddMana extends AbilityPart_Effect {
    target: GrammarKey;
    mana = "";
    manaFrom?: GrammarKey;
    colourFrom?: GrammarKey;
    amount: number | GrammarKey = 1;
    spellRestriction?: CardPredicate;
    bonus?: { amount: number; requires: readonly ZoneSelection[] };

    private manaAmount(): ManaAmount | undefined {
        const base = typeof this.amount === "number" ? this.amount : resolveAbilityGrammar(this.amount, this.ability);
        if (typeof base !== "number" || !Number.isSafeInteger(base) || base < 0)
            return;
        const bonus = this.bonus?.requires.every(selection => selectObjectsFromZone(this.ability, selection).length > 0)
            ? this.bonus.amount : 0;
        const amount = base + bonus;
        if (!amount) return;

        let mana: Readonly<ManaAmount>;
        if (this.manaFrom) {
            const stored = this.ability.slate[this.manaFrom]?.[0];
            if (!ManaUtility.isAmount(stored))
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
        const scaled: ManaAmount = [0, 0, 0, 0, 0, 0];
        for (let i = 0; i < scaled.length; i++)
            scaled[i] = mana[i] * amount;
        return scaled;
    }

    manaOutputs(player: Player, signal: string): ManaOutput[] {
        if (signal !== this.inSignal || resolveAbilityGrammar(this.target, this.ability) !== player) return [];
        const mana = this.manaAmount();
        return mana ? [{ mana, choices: [],
            restricted: this.spellRestriction ? [{ mana, predicate: this.spellRestriction }] : undefined }] : [];
    }

    perform(effect: OneShotEffect) {
        const player = resolveAbilityGrammar(this.target, this.ability);
        if (!(player instanceof Player)) return;
        const mana = this.manaAmount();
        if (mana) effect.performImmediate(new GameEvent_AddMana(player, mana, this.spellRestriction));
    }
}
