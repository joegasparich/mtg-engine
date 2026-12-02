import type { GrammarKey } from "@engine/abilities";
import { chooseOpponent } from "@engine/abilities/PlayerSelection";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { AbilityPart_Effect } from "./effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_ChooseOpponent extends AbilityPart_Effect {
    saveAs: GrammarKey;
    outSignal?: string;

    perform() {
        const { ability } = this;
        const player = ability.controller ?? ability.source.controller;
        if (!player)
            return;
        // CR 102.2, 608.2d: In a duel the opponent is determined. Otherwise choose on resolution.
        chooseOpponent(player, ability.source.name, opponent => {
            ability.slate[this.saveAs] = opponent ? [opponent] : [];
            if (this.outSignal)
                ability.fireSignal(this.outSignal);
        });
    }
}
