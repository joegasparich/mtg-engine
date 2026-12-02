import { removeCombatant } from "@engine/abilities/CombatRemoval";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { getObjectsFromSlateInZones } from "@engine/abilities/ZoneSelection";
import { Battlefield } from "@engine/Zone";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_RemoveFromCombat extends AbilityPart_Effect {
    permanentsFrom: string;
    unblockIfSoleBlocker = false;

    perform() {
        for (const permanent of getObjectsFromSlateInZones(this.ability, this.permanentsFrom, Battlefield))
            removeCombatant(permanent, this.unblockIfSoleBlocker);
    }
}
