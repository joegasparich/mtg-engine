import { RegisterAbilityPart } from "@engine/abilities/registry";
import { change,Layer } from "@engine/effects/Layers";
import { AbilityPart_PermanentEffect } from "./AbilityPart_PermanentEffect";

@RegisterAbilityPart
export class AbilityPart_SwitchPowerToughness extends AbilityPart_PermanentEffect {
    protected layerChanges() {
        // CR 613.4d: Switch the final modified values in layer 7d.
        return [change(Layer.SwitchPT, () => [] as const, state => {
            [state.power, state.toughness] = [state.toughness, state.power];
        })];
    }
}
