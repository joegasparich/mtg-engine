import { RegisterAbilityPart } from "@engine/abilities/registry";
import { getObjectsFromSlateInZones,type ZoneSelection,selectObjectsFromZone } from "@engine/abilities/ZoneSelection";
import { change,Layer } from "@engine/effects/Layers";
import { Battlefield,type ZoneKind } from "@engine/Zone";
import { AbilityPart } from "./AbilityPart";

@RegisterAbilityPart
export class AbilityPart_DefinePowerToughnessByCount extends AbilityPart {
    permanentsFrom?: string;
    selection?: ZoneSelection & { zone: ZoneKind.Battlefield };
    base = 0;

    layerEffect() {
        // 604.3, 613.4a: Define the source's P/T in every zone, before setters and modifiers.
        return {
            characteristicDefining: true,
            select: () => [this.ability.source],
            changes: [change(Layer.DefinePT,
                () => {
                    const objects = this.selection ? selectObjectsFromZone(this.ability, this.selection)
                        : getObjectsFromSlateInZones(this.ability, this.permanentsFrom, Battlefield);
                    return [objects.length + this.base] as const;
                },
                (state, count) => { state.power = count; state.toughness = count; })],
        };
    }
}
