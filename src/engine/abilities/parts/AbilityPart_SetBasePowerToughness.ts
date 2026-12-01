import { RegisterAbilityPart } from "@engine/abilities/registry";
import { getObjectsFromSlateInZones } from "@engine/abilities/ZoneSelection";
import { change,Layer } from "@engine/effects/Layers";
import { Battlefield } from "@engine/Zone";
import { AbilityPart } from "./AbilityPart";

@RegisterAbilityPart
export class AbilityPart_SetBasePowerToughness extends AbilityPart {
    permanentsFrom: string;
    power: number;
    toughness: number;

    layerEffect() {
        return { selectionKey: this.permanentsFrom,
            select: () => getObjectsFromSlateInZones(this.ability, this.permanentsFrom, Battlefield),
            changes: [change(Layer.SetPT, () => [this.power, this.toughness] as const, (state, power, toughness) => {
                state.power = power;
                state.toughness = toughness;
            })] };
    }
}
