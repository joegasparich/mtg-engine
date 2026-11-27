import type { GrammarKey } from "@engine/abilities";
import { type PlayerSelection,selectPlayers } from "@engine/abilities/PlayerSelection";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { AbilityPart_Effect } from "./effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_SelectPlayers extends AbilityPart_Effect implements PlayerSelection {
    target?: GrammarKey;
    opponentsOf?: GrammarKey;
    saveAs: string;
    outSignal?: string;

    perform() {
        const { ability } = this;
        ability.slate[this.saveAs] = selectPlayers(ability, this);
        if (this.outSignal)
            ability.fireSignal(this.outSignal);
    }
}
