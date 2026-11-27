import type { Ability,GrammarKey } from "@engine/abilities";
import { type PlayerSelection,selectPlayers } from "@engine/abilities/PlayerSelection";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { Battlefield } from "@engine/Zone";
import { defineComputedProperty } from "@utility/objectUtility";
import { AbilityPart } from "./AbilityPart";

@RegisterAbilityPart
export class AbilityPart_SelectPlayersContinuously extends AbilityPart implements PlayerSelection {
    target?: GrammarKey;
    opponentsOf?: GrammarKey;
    saveAs: string;
    private clearSelection?: () => void;

    setup(ability: Ability) {
        super.setup(ability);
        if (!(ability.source.zone instanceof Battlefield))
            return;

        this.clearSelection = defineComputedProperty(ability.slate, this.saveAs, () => selectPlayers(ability, this));
    }

    cleanup() {
        this.clearSelection?.();
        this.clearSelection = undefined;
    }
}
