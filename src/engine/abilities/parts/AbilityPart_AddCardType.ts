import { RegisterAbilityPart } from "@engine/abilities/registry";
import { getObjectsFromSlateInZones } from "@engine/abilities/ZoneSelection";
import { change,Layer } from "@engine/effects/Layers";
import { Battlefield } from "@engine/Zone";
import type { CardType } from "~/defs";
import { AbilityPart } from "./AbilityPart";

@RegisterAbilityPart
export class AbilityPart_AddCardType extends AbilityPart {
    permanentsFrom: string;
    cardType: CardType;

    layerEffect() {
        return { selectionKey: this.permanentsFrom,
            select: () => getObjectsFromSlateInZones(this.ability, this.permanentsFrom, Battlefield),
            changes: [change(Layer.Type, () => [this.cardType] as const, (state, type) => {
                if (!state.types.includes(type)) state.types = [...state.types, type];
            })] };
    }
}
