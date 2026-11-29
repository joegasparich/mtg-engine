import { RegisterAbilityPart } from "@engine/abilities/registry";
import { getObjectsFromSlateInZones } from "@engine/abilities/ZoneSelection";
import { change,Layer } from "@engine/effects/Layers";
import { Battlefield } from "@engine/Zone";
import { AbilityPart } from "./AbilityPart";

@RegisterAbilityPart
export class AbilityPart_DefinePowerToughnessByCount extends AbilityPart {
    permanentsFrom: string;

    layerEffect() {
        // 604.3, 613.4a: Define the source's P/T in every zone, before setters and modifiers.
        return {
            characteristicDefining: true,
            select: () => [this.ability.source],
            changes: [change(Layer.DefinePT,
                () => [getObjectsFromSlateInZones(this.ability, this.permanentsFrom, Battlefield).length] as const,
                (state, count) => { state.power = count; state.toughness = count; })],
        };
    }
}
