import { RegisterAbilityPart } from "@engine/abilities/registry";
import { change,Layer } from "@engine/effects/Layers";
import { AbilityPart_PermanentEffect } from "./AbilityPart_PermanentEffect";

@RegisterAbilityPart
export class AbilityPart_SetBasePowerToughness extends AbilityPart_PermanentEffect {
    power?: number;
    toughness?: number;

    protected layerChanges() {
        return [change(Layer.SetPT, () => [this.power, this.toughness] as const, (state, power, toughness) => {
            if (power !== undefined) state.power = power;
            if (toughness !== undefined) state.toughness = toughness;
        })];
    }
}
