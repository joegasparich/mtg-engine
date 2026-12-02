import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type AbilityAmount,resolveAbilityAmount } from "@engine/abilities/AbilityAmount";
import { change,Layer } from "@engine/effects/Layers";
import { AbilityPart_PermanentEffect } from "./AbilityPart_PermanentEffect";

@RegisterAbilityPart
export class AbilityPart_SetBasePowerToughness extends AbilityPart_PermanentEffect {
    power?: AbilityAmount;
    toughness?: AbilityAmount;

    protected layerChanges() {
        const values = () => [this.power === undefined ? undefined : resolveAbilityAmount(this.power, this.ability),
            this.toughness === undefined ? undefined : resolveAbilityAmount(this.toughness, this.ability)] as const;
        const fixed = this.continuous ? undefined : values();
        return [change(Layer.SetPT, () => fixed ?? values(), (state, power, toughness) => {
            if (power !== undefined) state.power = power;
            if (toughness !== undefined) state.toughness = toughness;
        })];
    }
}
