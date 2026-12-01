import { RegisterAbilityPart } from "@engine/abilities/registry";
import { change,Layer } from "@engine/effects/Layers";
import type { CardType } from "~/defs";
import { AbilityPart_PermanentEffect } from "./AbilityPart_PermanentEffect";

@RegisterAbilityPart
export class AbilityPart_AddCardType extends AbilityPart_PermanentEffect {
    cardType: CardType;

    protected layerChanges() {
        return [change(Layer.Type, () => [this.cardType] as const, (state, type) => {
            if (!state.types.includes(type)) state.types = [...state.types, type];
        })];
    }
}
