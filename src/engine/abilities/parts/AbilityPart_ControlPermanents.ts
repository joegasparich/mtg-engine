import { RegisterAbilityPart } from "@engine/abilities/registry";
import { change,Layer } from "@engine/effects/Layers";
import { AbilityPart_PermanentEffect } from "./AbilityPart_PermanentEffect";

@RegisterAbilityPart
export class AbilityPart_ControlPermanents extends AbilityPart_PermanentEffect {
    protected layerChanges() {
        const { source, controller } = this.ability;
        // CR 113.8 and 613.1b: A resolving ability uses its controller; a static ability uses the source's controller.
        if (!this.continuous && !controller) return [];
        return [change(Layer.Control, () => [this.continuous ? source.controller : controller] as const,
            (state, player) => { state.controller = player; })];
    }
}
