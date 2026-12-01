import type { GrammarKey } from "@engine/abilities";
import { type PlayerSelection,selectPlayers } from "@engine/abilities/PlayerSelection";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { ZoneKind } from "@engine/Zone";
import { AbilityPart_SlateValue } from "./AbilityPart_SlateValue";

@RegisterAbilityPart
export class AbilityPart_SelectPlayers extends AbilityPart_SlateValue implements PlayerSelection {
    target?: GrammarKey;
    opponentsOf?: GrammarKey;
    protected readonly activeZone = ZoneKind.Battlefield;

    protected values() {
        return selectPlayers(this.ability, this);
    }
}
